import { NotFoundException } from '@nestjs/common';
import type { IFileGateway } from '#/agent/file/domain';
import type { ShareLinkService } from '#/agent/shareLink/domain/shareLink.service';
import { AgentChannelGateway } from '../data/agentChannel.gateway';
import { AgentChannelMapper } from '../data/agentChannel.mapper';
import { AnswerRuleService } from './answerRule.service';

/**
 * Who an agent answers, over the real gateway and files kept in memory
 * (RANCH-126): the rule is read from the agent's own store, and a choice is
 * a record beside the channel files that the next start applies.
 */
const RECORD_PATH = 'data/channels/answer-rule.json';
const STORE_PATH = 'data/access.json';
const NOW = '2026-12-29T10:00:00.000Z';

const AGENT = { id: 'agent-a', isPublic: false };

const store = (name?: string) =>
  JSON.stringify({
    users: { '555': { userId: '555', status: 'active' } },
    ...(name ? { strategyOverride: { name } } : {}),
  });

function harness(seed: Record<string, string> = {}, shareLinkActive = false) {
  const files: Record<string, string> = { ...seed };
  const stub = {
    read: jest.fn(async (_agentId: string, path: string) => {
      if (files[path] === undefined) throw new NotFoundException(path);
      return { path, content: files[path] };
    }),
    save: jest.fn(async (_agentId: string, path: string, content: string) => {
      files[path] = content;
    }),
  };
  const shareLinks = {
    getState: jest.fn().mockResolvedValue({ active: shareLinkActive }),
  };
  const service = new AnswerRuleService(
    new AgentChannelGateway(
      stub as unknown as IFileGateway,
      new AgentChannelMapper(),
    ),
    shareLinks as unknown as ShareLinkService,
  );
  return { service, files, stub, shareLinks };
}

beforeEach(() => {
  jest.useFakeTimers({ now: new Date(NOW) });
});

afterEach(() => {
  jest.useRealTimers();
});

describe('AnswerRuleService.read: what the agent’s own store says', () => {
  it.each([
    ['public', 'everyone'],
    ['open', 'everyone'],
    ['approval', 'let_in'],
  ])('%s reads as %s', async (name, rule) => {
    const { service } = harness({ [STORE_PATH]: store(name) });

    expect(await service.read(AGENT)).toEqual({
      rule,
      alsoDecides: { shareLink: false, embed: false },
    });
  });

  it('no store, or a store with no rule, reads as only people let in', async () => {
    const seeds: Record<string, string>[] = [{}, { [STORE_PATH]: store() }];
    for (const seed of seeds) {
      const { service } = harness(seed);

      expect((await service.read(AGENT)).rule).toBe('let_in');
    }
  });

  it('a rule set from the agent’s chat that is neither reads as other, with its name', async () => {
    const { service } = harness({ [STORE_PATH]: store('allowlist') });

    expect(await service.read(AGENT)).toEqual({
      rule: 'other',
      runtimeName: 'allowlist',
      alsoDecides: { shareLink: false, embed: false },
    });
  });

  it('says what else the rule decides: an active share link, and an agent that is public', async () => {
    const { service, shareLinks } = harness({}, true);

    expect(
      (await service.read({ id: 'agent-a', isPublic: true })).alsoDecides,
    ).toEqual({ shareLink: true, embed: true });
    expect(shareLinks.getState).toHaveBeenCalledWith('agent-a');
  });

  it('names nobody who was let in, and writes nothing', async () => {
    const { service, stub } = harness({
      [STORE_PATH]: store('public'),
      [RECORD_PATH]: JSON.stringify({ rule: 'let_in', chosenAt: NOW }),
    });

    expect(JSON.stringify(await service.read(AGENT))).not.toContain('555');
    expect(stub.save).not.toHaveBeenCalled();
  });
});

describe('AnswerRuleService.choose: a choice waits for the next start', () => {
  it('is recorded in data/channels/answer-rule.json, and the store is not touched', async () => {
    const { service, files, stub } = harness({ [STORE_PATH]: store() });

    await service.choose(AGENT, 'everyone');

    expect(JSON.parse(files[RECORD_PATH])).toEqual({
      rule: 'everyone',
      chosenAt: NOW,
    });
    expect(files[STORE_PATH]).toBe(store());
    expect(stub.save).toHaveBeenCalledTimes(1);
  });

  it('answers the rule as it is now, and the choice that waits', async () => {
    const { service } = harness({ [STORE_PATH]: store() });

    expect(await service.choose(AGENT, 'everyone')).toEqual({
      rule: 'let_in',
      chosen: 'everyone',
      alsoDecides: { shareLink: false, embed: false },
    });
    expect((await service.read(AGENT)).chosen).toBe('everyone');
  });

  it('a second choice takes the place of the first', async () => {
    const { service, files } = harness();

    await service.choose(AGENT, 'everyone');
    const answers = await service.choose(AGENT, 'let_in');

    expect(answers.chosen).toBe('let_in');
    expect(JSON.parse(files[RECORD_PATH])).toEqual({
      rule: 'let_in',
      chosenAt: NOW,
    });
  });

  it('once a start has applied it and removed the record, nothing waits', async () => {
    const { service, files } = harness();
    await service.choose(AGENT, 'everyone');

    files[STORE_PATH] = store('public');
    delete files[RECORD_PATH];

    expect(await service.read(AGENT)).toEqual({
      rule: 'everyone',
      alsoDecides: { shareLink: false, embed: false },
    });
  });

  it('a record that holds no rule one can choose is read as no choice', async () => {
    const { service } = harness({
      [RECORD_PATH]: JSON.stringify({ rule: 'public' }),
    });

    expect(await service.read(AGENT)).not.toHaveProperty('chosen');
  });
});
