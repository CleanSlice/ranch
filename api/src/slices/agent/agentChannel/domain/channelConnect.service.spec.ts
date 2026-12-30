import { BadRequestException, NotFoundException } from '@nestjs/common';
import type { IFileGateway } from '#/agent/file/domain';
import type { IBridleGateway } from '#/bridle/domain/bridle.gateway';
import { AgentChannelGateway } from '../data/agentChannel.gateway';
import { AgentChannelMapper } from '../data/agentChannel.mapper';
import type { ChannelCheckService } from './channelCheck.service';
import { ChannelRefusal } from './channelCheck.service';
import {
  ChannelConnectService,
  adminIdsAsStored,
} from './channelConnect.service';

/**
 * The save, as the route and the tool both make it (RANCH-126), over the
 * real gateway and an agent's files in memory: what is in the file after a
 * call is what the test reads. Only Telegram is a stand-in.
 */
const TELEGRAM_PATH = 'data/channels/telegram.json';
const LEGACY_PATH = 'data/channels.json';

const TOKEN = `123456789:${'A'.repeat(35)}`;
const NEW_TOKEN = `987654321:${'B'.repeat(35)}`;

const OPERATOR = { accountKey: 'user-admin', isOperator: true };
const CREATOR = { accountKey: 'user-creator', isOperator: false };

function harness(seed: Record<string, string> = {}) {
  const files: Record<string, string> = { ...seed };
  const store = {
    read: jest.fn(async (_agentId: string, path: string) => {
      if (files[path] === undefined) throw new NotFoundException(path);
      return { path, content: files[path] };
    }),
    save: jest.fn(async (_agentId: string, path: string, content: string) => {
      files[path] = content;
    }),
  };
  const check = {
    checkToSave: jest.fn().mockResolvedValue({ username: 'docs_helper_bot' }),
  };
  // The hub: whether it had a runtime to tell is its own business.
  const hub = { notifyChannelsSaved: jest.fn(() => false) };
  const service = new ChannelConnectService(
    new AgentChannelGateway(
      store as unknown as IFileGateway,
      new AgentChannelMapper(),
    ),
    check as unknown as ChannelCheckService,
    hub as unknown as IBridleGateway,
  );
  const stored = () =>
    JSON.parse(files[TELEGRAM_PATH]) as Record<string, unknown>;
  return { service, check, store, files, stored, hub };
}

const telegram = (config: { botToken?: string; adminIds?: string }) => [
  { type: 'telegram' as const, config },
];

const connected = (more: Record<string, unknown> = {}) => ({
  [TELEGRAM_PATH]: JSON.stringify({
    botToken: TOKEN,
    botName: 'bakery_bot',
    ...more,
  }),
});

describe('ChannelConnectService: a token is checked before it is saved', () => {
  it('saves an accepted token under the username Telegram gave', async () => {
    const { service, check, stored } = harness();

    const saved = await service.save(
      'agent-a',
      telegram({ botToken: TOKEN }),
      OPERATOR,
    );

    expect(check.checkToSave).toHaveBeenCalledWith(TOKEN, {
      accountKey: 'user-admin',
      agentId: 'agent-a',
    });
    expect(stored()).toMatchObject({
      botToken: TOKEN,
      botName: 'docs_helper_bot',
    });
    expect(saved.channels).toEqual([
      {
        type: 'telegram',
        config: {
          botToken: TOKEN,
          botName: 'docs_helper_bot',
          adminIds: undefined,
        },
      },
    ]);
    expect(saved.adminIdsLeftOut).toBe(false);
  });

  it('takes no name from the request, whatever it holds', async () => {
    const { service, stored } = harness();

    await service.save(
      'agent-a',
      [
        {
          type: 'telegram',
          config: { botToken: TOKEN, botName: 'typed_by_hand' },
        },
      ],
      OPERATOR,
    );

    expect(stored().botName).toBe('docs_helper_bot');
  });

  it('a pasted token loses the space and the line break around it', async () => {
    const { service, check, stored } = harness();

    await service.save(
      'agent-a',
      telegram({ botToken: `  ${TOKEN}\n` }),
      OPERATOR,
    );

    expect(check.checkToSave.mock.calls[0][0]).toBe(TOKEN);
    expect(stored().botToken).toBe(TOKEN);
  });

  it.each([
    ['CHANNEL_TOKEN_SHAPE'],
    ['CHANNEL_TOKEN_REFUSED'],
    ['CHANNEL_BOT_IN_USE'],
    ['CHANNEL_CHECK_UNREACHABLE'],
    ['RATE_LIMITED'],
  ] as const)(
    'a token refused with %s saves nothing: the stored connection is as it was',
    async (code) => {
      const before = connected({ adminIds: '42' });
      const { service, check, store, files } = harness(before);
      check.checkToSave.mockRejectedValue(new ChannelRefusal(code, 'No.'));

      await expect(
        service.save(
          'agent-a',
          telegram({ botToken: NEW_TOKEN, adminIds: '7' }),
          OPERATOR,
        ),
      ).rejects.toMatchObject({ code });

      expect(store.save).not.toHaveBeenCalled();
      expect(files[TELEGRAM_PATH]).toBe(before[TELEGRAM_PATH]);
    },
  );

  it('a refused first connection leaves no file behind', async () => {
    const { service, check, files } = harness();
    check.checkToSave.mockRejectedValue(
      new ChannelRefusal('CHANNEL_TOKEN_REFUSED', 'No.'),
    );

    await expect(
      service.save('agent-a', telegram({ botToken: TOKEN }), OPERATOR),
    ).rejects.toBeInstanceOf(ChannelRefusal);

    expect(files).toEqual({});
  });

  it.each([[''], [undefined], ['   ']])(
    'an empty token (%p) keeps the stored one and its name, and calls nobody',
    async (botToken) => {
      const { service, check, stored } = harness(connected());

      await service.save(
        'agent-a',
        telegram({ botToken, adminIds: '42' }),
        OPERATOR,
      );

      expect(check.checkToSave).not.toHaveBeenCalled();
      expect(stored()).toMatchObject({
        botToken: TOKEN,
        botName: 'bakery_bot',
        adminIds: '42',
      });
    },
  );

  it('an empty token with none stored is refused, as before, and calls nobody', async () => {
    const { service, check, store } = harness();

    await expect(
      service.save('agent-a', telegram({}), OPERATOR),
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(check.checkToSave).not.toHaveBeenCalled();
    expect(store.save).not.toHaveBeenCalled();
  });

  it('a replaced token takes the new bot’s username', async () => {
    const { service, stored } = harness(connected({ adminIds: '42' }));

    await service.save('agent-a', telegram({ botToken: NEW_TOKEN }), OPERATOR);

    expect(stored()).toMatchObject({
      botToken: NEW_TOKEN,
      botName: 'docs_helper_bot',
      adminIds: '42',
    });
  });

  it('an empty list disconnects, and nobody is called', async () => {
    const { service, check, stored } = harness(connected({ adminIds: '42' }));

    const saved = await service.save('agent-a', [], OPERATOR);

    expect(check.checkToSave).not.toHaveBeenCalled();
    expect(saved.channels).toEqual([]);
    expect(stored()).toEqual({
      removed: true,
      adminIds: '42',
      savedAt: expect.any(String) as unknown,
      forgetBefore: expect.any(String) as unknown,
    });
  });

  it('checks the one entry that is saved when a messenger is named twice', async () => {
    const { service, check, stored } = harness();

    await service.save(
      'agent-a',
      [...telegram({ botToken: TOKEN }), ...telegram({ botToken: NEW_TOKEN })],
      OPERATOR,
    );

    expect(check.checkToSave.mock.calls.map((call) => call[0])).toEqual([
      NEW_TOKEN,
    ]);
    expect(stored().botToken).toBe(NEW_TOKEN);
  });
});

/**
 * RANCH-126, pull request 4. A running agent writes its own copy of the
 * channel file back, so it is told to read the folder again once the save is
 * in storage (`channels_saved`), and a disconnect notes the time before which
 * the people let in over that messenger are forgotten (`forgetBefore`).
 */
describe('ChannelConnectService: the running agent is told, and a disconnect is noted', () => {
  it('tells the agent after the file is in storage: a connect, a replace and a disconnect', async () => {
    const { service, store, hub } = harness();

    for (const [channels, saves] of [
      [telegram({ botToken: TOKEN }), 1],
      [telegram({ botToken: NEW_TOKEN }), 2],
      [[], 3],
    ] as const) {
      await service.save('agent-a', [...channels], CREATOR);

      expect(hub.notifyChannelsSaved.mock.calls).toHaveLength(saves);
      expect(hub.notifyChannelsSaved).toHaveBeenLastCalledWith('agent-a');
      // The runtime reads at once, so the write comes first.
      expect(store.save.mock.invocationCallOrder[saves - 1]).toBeLessThan(
        hub.notifyChannelsSaved.mock.invocationCallOrder[saves - 1],
      );
    }
  });

  it('tells nobody about a save that was refused, or one that could not be written', async () => {
    const { service, check, store, hub } = harness(connected());
    check.checkToSave.mockRejectedValueOnce(
      new ChannelRefusal('CHANNEL_TOKEN_REFUSED', 'No.'),
    );
    await expect(
      service.save('agent-a', telegram({ botToken: NEW_TOKEN }), OPERATOR),
    ).rejects.toBeInstanceOf(ChannelRefusal);

    store.save.mockRejectedValueOnce(new Error('s3 is down'));
    await expect(
      service.save('agent-a', telegram({ botToken: NEW_TOKEN }), OPERATOR),
    ).rejects.toThrow('s3 is down');

    expect(hub.notifyChannelsSaved).not.toHaveBeenCalled();
  });

  it('a disconnect notes its time, a connect after it keeps that time, and the next disconnect moves it', async () => {
    jest.useFakeTimers({ now: new Date('2026-12-30T08:00:00.000Z') });
    try {
      const { service, stored } = harness(connected({ adminIds: '42' }));

      await service.save('agent-a', [], CREATOR);
      expect(stored()).toEqual({
        removed: true,
        adminIds: '42',
        savedAt: '2026-12-30T08:00:00.000Z',
        forgetBefore: '2026-12-30T08:00:00.000Z',
      });

      jest.setSystemTime(new Date('2026-12-30T09:00:00.000Z'));
      await service.save('agent-a', telegram({ botToken: NEW_TOKEN }), CREATOR);
      // And a save that changes nothing a running agent has to take.
      await service.save('agent-a', telegram({}), OPERATOR);
      expect(stored()).toEqual({
        botToken: NEW_TOKEN,
        botName: 'docs_helper_bot',
        adminIds: '42',
        savedAt: '2026-12-30T09:00:00.000Z',
        forgetBefore: '2026-12-30T08:00:00.000Z',
      });

      jest.setSystemTime(new Date('2026-12-30T10:00:00.000Z'));
      await service.save('agent-a', [], OPERATOR);
      expect(stored().forgetBefore).toBe('2026-12-30T10:00:00.000Z');
    } finally {
      jest.useRealTimers();
    }
  });

  it('a bot that was never disconnected has no such time', async () => {
    const { service, stored } = harness();

    await service.save('agent-a', telegram({ botToken: TOKEN }), OPERATOR);

    expect(stored()).not.toHaveProperty('forgetBefore');
  });
});

describe('ChannelConnectService: admin chat ids', () => {
  it.each([
    ['42', '42'],
    ['42, 43', '42,43'],
    [' 42 ,, -1001234567890 ,7 ', '42,-1001234567890,7'],
    ['42 43\n44', '42,43,44'],
    ['', ''],
    [' , ', ''],
  ])('%p is stored as %p: one comma between ids', (typed, stored) => {
    expect(adminIdsAsStored(typed)).toBe(stored);
  });

  it.each([['@docs_helper'], ['42;43'], ['4-2'], ['--42'], ['-'], ['42.5']])(
    'refuses %p: digits, a minus, commas and spaces only',
    (typed) => {
      expect(() => adminIdsAsStored(typed)).toThrow(BadRequestException);
    },
  );

  it('an operator sets them, in one form', async () => {
    const { service, stored } = harness(connected());

    await service.save('agent-a', telegram({ adminIds: '42, 43 ' }), OPERATOR);

    expect(stored().adminIds).toBe('42,43');
  });

  it('an operator clears them with an empty string, and keeps them by leaving the field out', async () => {
    const { service, stored } = harness(connected({ adminIds: '42' }));

    await service.save('agent-a', telegram({}), OPERATOR);
    expect(stored().adminIds).toBe('42');

    await service.save('agent-a', telegram({ adminIds: '' }), OPERATOR);
    expect(stored()).not.toHaveProperty('adminIds');
  });

  it('adminIds null keeps the stored ids and calls nobody', async () => {
    const { service, check, stored } = harness(connected({ adminIds: '42' }));

    await service.save(
      'agent-a',
      telegram({ adminIds: null as never }),
      OPERATOR,
    );

    expect(check.checkToSave).not.toHaveBeenCalled();
    expect(stored().adminIds).toBe('42');
  });

  it('ids an operator mistyped are refused before Telegram is asked, and nothing is saved', async () => {
    const { service, check, store } = harness();

    await expect(
      service.save(
        'agent-a',
        telegram({ botToken: TOKEN, adminIds: 'me' }),
        OPERATOR,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(check.checkToSave).not.toHaveBeenCalled();
    expect(store.save).not.toHaveBeenCalled();
  });

  describe('from a caller who is not an operator', () => {
    it('are left out, and the save says so', async () => {
      const { service, stored } = harness();

      const saved = await service.save(
        'agent-a',
        telegram({ botToken: TOKEN, adminIds: '666' }),
        CREATOR,
      );

      expect(saved.adminIdsLeftOut).toBe(true);
      expect(stored()).not.toHaveProperty('adminIds');
      expect(saved.channels[0].config.adminIds).toBeUndefined();
    });

    it('are not even read: what cannot be set is not checked', async () => {
      const { service } = harness(connected());

      await expect(
        service.save('agent-a', telegram({ adminIds: 'me' }), CREATOR),
      ).resolves.toMatchObject({ adminIdsLeftOut: true });
    });

    it('a save that names none says nothing was left out', async () => {
      const { service } = harness(connected());

      const saved = await service.save('agent-a', telegram({}), CREATOR);

      expect(saved.adminIdsLeftOut).toBe(false);
    });

    it('cannot clear what an operator stored', async () => {
      const { service, stored } = harness(connected({ adminIds: '42' }));

      await service.save('agent-a', telegram({ adminIds: '' }), CREATOR);

      expect(stored().adminIds).toBe('42');
    });

    it('an operator’s stored ids survive a replace, a disconnect and a reconnect', async () => {
      const { service, stored } = harness(connected({ adminIds: '42,43' }));

      await service.save(
        'agent-a',
        telegram({ botToken: NEW_TOKEN, adminIds: '666' }),
        CREATOR,
      );
      expect(stored()).toMatchObject({
        botToken: NEW_TOKEN,
        adminIds: '42,43',
      });

      await service.save('agent-a', [], CREATOR);
      expect(stored()).toMatchObject({ removed: true, adminIds: '42,43' });
      expect(stored()).not.toHaveProperty('botToken');

      await service.save(
        'agent-a',
        telegram({ botToken: TOKEN, adminIds: '' }),
        CREATOR,
      );
      expect(stored()).toMatchObject({ botToken: TOKEN, adminIds: '42,43' });
      expect(stored()).not.toHaveProperty('removed');
    });

    it('a save on an agent configured long ago carries the ids and the name over from the old file', async () => {
      const legacy = JSON.stringify({
        telegram: { botToken: TOKEN, botName: 'bakery_bot', adminIds: '42' },
      });
      const { service, check, stored, files } = harness({
        [LEGACY_PATH]: legacy,
      });

      await service.save('agent-a', telegram({ adminIds: '666' }), CREATOR);

      expect(check.checkToSave).not.toHaveBeenCalled();
      expect(stored()).toEqual({
        botToken: TOKEN,
        botName: 'bakery_bot',
        adminIds: '42',
      });
      // Read, never written.
      expect(files[LEGACY_PATH]).toBe(legacy);
    });
  });
});
