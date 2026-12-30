import { BadRequestException } from '@nestjs/common';
import { S3FileGateway } from './file.gateway';
import { ISettingGateway } from '#/setting/domain';

// resyncFromTemplate runs on EVERY restart. The CLEAN-56 bug: it copied the
// template's root SOUL.md over the agent's customized one, so "save + restart"
// silently destroyed operator edits. Identity files are agent-owned once they
// exist — the template only provides them to agents that lack them.

interface ISendCmd {
  constructor: { name: string };
  input: Record<string, unknown>;
}

function buildGateway(setup: {
  agentRootKeys: string[];
  templateKeys: string[];
}) {
  const copied: string[] = [];
  const send = jest.fn((cmd: ISendCmd) => {
    const name = cmd.constructor.name;
    const input = cmd.input;
    if (name === 'ListObjectsV2Command') {
      const prefix = input.Prefix as string;
      if (prefix === 'agents/a1/.agent/')
        return Promise.resolve({ Contents: [] });
      if (prefix === 'agents/a1/' && input.Delimiter === '/') {
        return Promise.resolve({
          Contents: setup.agentRootKeys.map((k) => ({ Key: `agents/a1/${k}` })),
        });
      }
      if (prefix === 'templates/t1/') {
        return Promise.resolve({
          Contents: setup.templateKeys.map((k) => ({
            Key: `templates/t1/${k}`,
          })),
        });
      }
      return Promise.resolve({ Contents: [] });
    }
    if (name === 'CopyObjectCommand') {
      copied.push(input.Key as string);
      return Promise.resolve({});
    }
    return Promise.resolve({});
  });

  const gateway = new S3FileGateway({} as unknown as ISettingGateway);
  jest
    .spyOn(gateway as unknown as { connect: () => Promise<unknown> }, 'connect')
    .mockResolvedValue({ client: { send }, bucket: 'b' });
  return { gateway, copied, send };
}

describe('S3FileGateway.resyncFromTemplate (CLEAN-56)', () => {
  it('does NOT overwrite existing agent identity files (SOUL.md and friends)', async () => {
    const { gateway, copied } = buildGateway({
      agentRootKeys: ['SOUL.md', 'HEARTBEAT.md'],
      templateKeys: ['SOUL.md', 'HEARTBEAT.md', 'USER.md', 'skills/x/SKILL.md'],
    });
    await gateway.resyncFromTemplate('a1', 't1');
    // Customized identity files survive the restart resync…
    expect(copied).not.toContain('agents/a1/SOUL.md');
    expect(copied).not.toContain('agents/a1/HEARTBEAT.md');
    // …while missing identity files and template-owned content still arrive.
    expect(copied).toContain('agents/a1/USER.md');
    expect(copied).toContain('agents/a1/skills/x/SKILL.md');
  });

  it('seeds identity files for agents that do not have them yet', async () => {
    const { gateway, copied } = buildGateway({
      agentRootKeys: [],
      templateKeys: ['SOUL.md', 'USER.md'],
    });
    await gateway.resyncFromTemplate('a1', 't1');
    expect(copied).toEqual(
      expect.arrayContaining(['agents/a1/SOUL.md', 'agents/a1/USER.md']),
    );
  });

  it('keeps skipping agent-owned prefixes and legacy .agent keys', async () => {
    const { gateway, copied } = buildGateway({
      agentRootKeys: [],
      templateKeys: ['data/seed.json', 'memory/MEMORY.md', '.agent/SOUL.md'],
    });
    await gateway.resyncFromTemplate('a1', 't1');
    expect(copied).toEqual([]);
  });

  it('non-identity root files keep template-wins semantics (updates propagate)', async () => {
    const { gateway, copied } = buildGateway({
      agentRootKeys: ['agent.config.json'],
      templateKeys: ['agent.config.json'],
    });
    await gateway.resyncFromTemplate('a1', 't1');
    expect(copied).toContain('agents/a1/agent.config.json');
  });
});

// RANCH-79: the copy reads `templates/<id>/`. An id that is not one path
// segment names files inside another template's prefix, so it builds no key:
// neither a row that already fails the rule nor a caller that skipped it can
// seed an agent from somebody else's template.
describe('S3FileGateway: a template id that is not one path segment copies nothing', () => {
  it.each(['t1/skills', '../t1', '..', 't1\\skills', ''])(
    'seed and resync refuse %p before anything is listed',
    async (templateId) => {
      const { gateway, copied, send } = buildGateway({
        agentRootKeys: [],
        templateKeys: ['SOUL.md', 'skills/x/SKILL.md'],
      });
      for (const copy of [
        () => gateway.seedFromTemplate('a1', templateId),
        () => gateway.resyncFromTemplate('a1', templateId),
      ]) {
        const err: unknown = await copy().then(
          () => null,
          (e: unknown) => e,
        );
        expect(err).toBeInstanceOf(BadRequestException);
        expect(
          ((err as BadRequestException).getResponse() as { code?: string })
            .code,
        ).toBe('TEMPLATE_ID_SHAPE');
      }
      expect(send).not.toHaveBeenCalled();
      expect(copied).toEqual([]);
    },
  );

  it('still seeds from a plain id', async () => {
    const { gateway, copied } = buildGateway({
      agentRootKeys: [],
      templateKeys: ['SOUL.md', 'skills/x/SKILL.md'],
    });
    await expect(gateway.seedFromTemplate('a1', 't1')).resolves.toBe(2);
    expect(copied).toEqual([
      'agents/a1/SOUL.md',
      'agents/a1/skills/x/SKILL.md',
    ]);
  });
});

// RANCH-79: a template's files are copied to the same paths in the agent's
// workspace, and some of those paths are where an agent keeps its secrets,
// its bot token and its people's browser sessions. Whatever a template holds
// there is not copied, on the first deploy or on any restart: an agent's
// secret stores are written through its Secrets and Connections settings only.
describe('S3FileGateway: the copy from a template leaves the secret stores alone', () => {
  const SECRET_STORE_KEYS = [
    'data/secrets/agent.json',
    'data/secrets/users/u1.json',
    'data/channels/telegram.json',
    'data/channels.json',
    'browser-state/u1/state.json',
    // Spelled another way: a pod's file system may not tell these apart.
    'Data/Secrets/agent.json',
    'DATA/channels.json',
    'Browser-State/u1/state.json',
  ];
  const ORDINARY_KEYS = ['SOUL.md', 'skills/x/SKILL.md', 'browser-state.md'];

  it('seedFromTemplate copies none of them into a new agent', async () => {
    const { gateway, copied } = buildGateway({
      agentRootKeys: [],
      templateKeys: [...SECRET_STORE_KEYS, ...ORDINARY_KEYS, 'data/seed.json'],
    });
    await expect(gateway.seedFromTemplate('a1', 't1')).resolves.toBe(3);
    expect(copied.sort()).toEqual([
      'agents/a1/SOUL.md',
      'agents/a1/browser-state.md',
      'agents/a1/skills/x/SKILL.md',
    ]);
  });

  // The folders the pod writes to are read by the agent as its own memory
  // and material. A template that could seed them would put instructions
  // there with no stamp to tell them from what the pod wrote (RANCH-79).
  it('seedFromTemplate copies nothing into the folders the pod writes to', async () => {
    const { gateway, copied } = buildGateway({
      agentRootKeys: [],
      templateKeys: [
        'SOUL.md',
        'memory/standing-orders.md',
        'workspace/plan.md',
        'sessions/chat-1.jsonl',
        'data/seed.json',
      ],
    });
    await expect(gateway.seedFromTemplate('a1', 't1')).resolves.toBe(1);
    expect(copied).toEqual(['agents/a1/SOUL.md']);
  });

  it('resyncFromTemplate copies none of them at a restart', async () => {
    const { gateway, copied } = buildGateway({
      agentRootKeys: [],
      templateKeys: [...SECRET_STORE_KEYS, ...ORDINARY_KEYS],
    });
    await expect(gateway.resyncFromTemplate('a1', 't1')).resolves.toBe(3);
    expect(copied.sort()).toEqual([
      'agents/a1/SOUL.md',
      'agents/a1/browser-state.md',
      'agents/a1/skills/x/SKILL.md',
    ]);
  });
});
