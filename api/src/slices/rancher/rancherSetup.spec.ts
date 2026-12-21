import type { IAgentData } from '#/agent/agent/domain';
import type { ITemplateData } from '#/agent/template/domain';
import { isLocalInstall } from './domain/localInstall';
import { pickRancherLlm, rancherLlmOf } from './domain/rancherLlm';
import { RancherService } from './domain/rancher.service';
import {
  RANCHER_AGENT_NAME,
  RANCHER_TEMPLATE_ID,
  RancherSetupError,
} from './domain/rancher.types';

/**
 * First-run setup (RANCH-31). The console used to create the Ranch admin
 * agent itself, in two calls, with a model it picked from a list. Two
 * browsers pressing the button both created one, and the second create
 * demoted and redeployed the first. `ensureAgent` is the one operation now:
 * it looks first, refuses with a reason, and overlapping calls share a run.
 */

type Llm = {
  id: string;
  provider: string;
  model: string;
  label: string | null;
  status: string;
  supportsChat: boolean;
  supportsEmbedding: boolean;
  createdAt: Date;
};

const llm = (id: string, over: Partial<Llm> = {}): Llm => ({
  id,
  provider: 'claude',
  model: 'model-x',
  label: null,
  status: 'active',
  supportsChat: true,
  supportsEmbedding: false,
  createdAt: new Date('2026-12-01T00:00:00Z'),
  ...over,
});

const TEMPLATE = {
  id: RANCHER_TEMPLATE_ID,
  name: 'Rancher',
} as unknown as ITemplateData;

interface IWorld {
  llms: Llm[];
  settings: Record<string, string>;
  template: ITemplateData | null;
  files: string[];
  admin: IAgentData | null;
  /** What an upload does: 'ok' writes the files, anything else is the error it throws. */
  upload: string;
  createDelayMs: number;
}

function harness(over: Partial<IWorld> = {}) {
  const world: IWorld = {
    llms: [llm('llm-1')],
    settings: { s3_bucket: 'ranch-agent-data' },
    template: null,
    files: [],
    admin: null,
    upload: 'ok',
    createDelayMs: 0,
    ...over,
  };
  const calls = {
    createTemplate: 0,
    uploads: 0,
    createAgent: [] as Array<{ input: Record<string, unknown>; opts: unknown }>,
    deploys: 0,
  };

  const templateGateway = {
    findById: () => Promise.resolve(world.template),
    createWithId: () => {
      calls.createTemplate += 1;
      world.template = TEMPLATE;
      return Promise.resolve(TEMPLATE);
    },
    setMcps: () => Promise.resolve(TEMPLATE),
  };
  const templateFileGateway = {
    list: () =>
      Promise.resolve(
        world.files.map((path) => ({ path, size: 1, updatedAt: new Date(0) })),
      ),
    uploadMany: (_id: string, uploads: Array<{ path: string }>) => {
      calls.uploads += 1;
      if (world.upload !== 'ok') return Promise.reject(new Error(world.upload));
      world.files = uploads.map((u) => u.path);
      return Promise.resolve();
    },
    wipe: () => Promise.resolve(),
  };
  const agentGateway = {
    findAdmin: () => Promise.resolve(world.admin),
  };
  const llmGateway = { findAll: () => Promise.resolve(world.llms) };
  const settingGateway = {
    findByKey: (_group: string, name: string) =>
      Promise.resolve(
        name in world.settings ? { value: world.settings[name] } : null,
      ),
    upsert: () => Promise.resolve(),
  };
  const mcpServerGateway = { findById: () => Promise.resolve(null) };
  const scenarioGateway = {
    findAll: () => Promise.resolve([{ id: 's-1' }]),
    delete: () => Promise.resolve(),
  };
  const scenarioService = { seedFromDir: () => Promise.resolve() };
  // The one way an agent becomes the assistant (RANCH-79); `opts` is the
  // acceptance, which for the setup is `{ setup: true }`.
  const promotion = {
    createAsAssistant: async (
      input: Record<string, unknown>,
      opts: unknown,
    ) => {
      calls.createAgent.push({ input, opts });
      if (world.createDelayMs) {
        await new Promise((resolve) =>
          setTimeout(resolve, world.createDelayMs),
        );
      }
      world.admin = {
        id: 'agent-ranch',
        name: input.name,
        templateId: input.templateId,
        llmCredentialId: input.llmCredentialId,
        isAdmin: true,
        createdById: input.createdById,
      } as unknown as IAgentData;
      return { agent: world.admin, previousId: null, notice: null };
    },
  };

  const service = new RancherService(
    templateGateway as never,
    templateFileGateway as never,
    agentGateway as never,
    llmGateway as never,
    settingGateway as never,
    mcpServerGateway as never,
    scenarioGateway as never,
    scenarioService as never,
    promotion as never,
  );
  return { world, calls, service };
}

const refusal = async (run: Promise<unknown>): Promise<RancherSetupError> => {
  try {
    await run;
  } catch (err) {
    if (err instanceof RancherSetupError) return err;
    throw err;
  }
  throw new Error('expected a refusal');
};

describe('isLocalInstall', () => {
  it('is a run with no baked version, whatever NODE_ENV says', () => {
    expect(isLocalInstall({})).toBe(true);
    expect(isLocalInstall({ RANCH_VERSION: '' })).toBe(true);
    expect(isLocalInstall({ RANCH_VERSION: '  ' })).toBe(true);
    expect(isLocalInstall({ RANCH_VERSION: '0.3.131' })).toBe(false);
    // Production runs with NODE_ENV=dev: it must not make a built image local.
    expect(
      isLocalInstall({ RANCH_VERSION: '0.3.131', NODE_ENV: 'dev' } as never),
    ).toBe(false);
    expect(isLocalInstall({ NODE_ENV: 'production' } as never)).toBe(true);
  });
});

describe('pickRancherLlm', () => {
  it('takes the earliest connected active chat credential, whatever the order', () => {
    const list = [
      llm('late', { createdAt: new Date('2026-12-03T00:00:00Z') }),
      llm('early', { createdAt: new Date('2026-11-01T00:00:00Z') }),
    ];
    expect(pickRancherLlm(list)?.id).toBe('early');
    expect(pickRancherLlm([...list].reverse())?.id).toBe('early');
  });

  it('skips an inactive one and one that cannot chat', () => {
    const list = [
      llm('off', {
        status: 'inactive',
        createdAt: new Date('2026-10-01T00:00:00Z'),
      }),
      llm('embed', {
        supportsChat: false,
        supportsEmbedding: true,
        createdAt: new Date('2026-10-02T00:00:00Z'),
      }),
      llm('chat', { createdAt: new Date('2026-12-01T00:00:00Z') }),
    ];
    expect(pickRancherLlm(list)?.id).toBe('chat');
    expect(pickRancherLlm(list.slice(0, 2))).toBeNull();
  });

  it('answers four display fields and nothing else', () => {
    const picked = pickRancherLlm([
      { ...llm('llm-1', { label: 'main' }), apiKey: 'sk-secret' } as never,
    ]);
    expect(picked).toEqual({
      id: 'llm-1',
      provider: 'claude',
      model: 'model-x',
      label: 'main',
    });
    expect(JSON.stringify(picked)).not.toContain('sk-secret');
  });

  it('an existing Rancher answers with its own credential', () => {
    const list = [
      llm('early', { createdAt: new Date('2026-11-01T00:00:00Z') }),
      llm('own', { createdAt: new Date('2026-12-03T00:00:00Z') }),
    ];
    expect(rancherLlmOf(list, { llmCredentialId: 'own' })?.id).toBe('own');
    expect(rancherLlmOf(list, { llmCredentialId: null })?.id).toBe('early');
    expect(rancherLlmOf(list, { llmCredentialId: 'gone' })?.id).toBe('early');
    expect(rancherLlmOf(list, null)?.id).toBe('early');
  });
});

describe('RancherService.getStatus', () => {
  it('tells whether the template has its files, and which model the Rancher gets', async () => {
    const { service, world } = harness({ template: TEMPLATE });
    expect(await service.getStatus()).toMatchObject({
      hasLlm: true,
      hasS3: true,
      templateSeeded: false,
      rancherLlm: { id: 'llm-1' },
    });
    world.files = ['SOUL.md'];
    expect(await service.getStatus()).toMatchObject({ templateSeeded: true });
  });

  it('a template that cannot be listed is not seeded, and the status still answers', async () => {
    const { service } = harness({ template: TEMPLATE, files: ['SOUL.md'] });
    (
      service as unknown as {
        templateFileGateway: { list: () => Promise<never> };
      }
    ).templateFileGateway.list = () =>
      Promise.reject(new Error('S3 bucket is not configured'));
    expect(await service.getStatus()).toMatchObject({ templateSeeded: false });
  });

  it('no template: not seeded, and nothing is listed', async () => {
    const { service } = harness();
    expect(await service.getStatus()).toMatchObject({
      template: null,
      templateSeeded: false,
    });
  });
});

describe('RancherService.ensureTemplate', () => {
  it('creates and seeds a template that is not there', async () => {
    const { service, calls, world } = harness();
    await service.ensureTemplate();
    expect(calls.createTemplate).toBe(1);
    expect(calls.uploads).toBe(1);
    expect(world.files.length).toBeGreaterThan(0);
  });

  it('seeds again a template that exists with no files', async () => {
    const { service, calls, world } = harness({ template: TEMPLATE });
    await service.ensureTemplate();
    expect(calls.createTemplate).toBe(0);
    expect(calls.uploads).toBe(1);
    expect(world.files.length).toBeGreaterThan(0);
  });

  it('leaves a seeded template alone', async () => {
    const { service, calls } = harness({
      template: TEMPLATE,
      files: ['SOUL.md'],
    });
    await service.ensureTemplate();
    expect(calls.uploads).toBe(0);
  });

  it('overlapping calls run the seed once', async () => {
    const { service, calls } = harness();
    await Promise.all([service.ensureTemplate(), service.ensureTemplate()]);
    expect(calls.createTemplate).toBe(1);
    expect(calls.uploads).toBe(1);
  });
});

describe('RancherService.ensureAgent', () => {
  it('returns the Ranch admin agent that exists and creates nothing', async () => {
    const admin = { id: 'agent-ranch', isAdmin: true } as unknown as IAgentData;
    const { service, calls } = harness({ admin });
    const result = await service.ensureAgent('owner-1');
    expect(result).toEqual({ agent: admin, created: false });
    expect(calls.createAgent).toEqual([]);
    expect(calls.createTemplate).toBe(0);
    expect(calls.uploads).toBe(0);
  });

  it('creates it on the template, with the picked model, as the admin agent', async () => {
    const { service, calls } = harness({
      llms: [
        llm('late', { createdAt: new Date('2026-12-03T00:00:00Z') }),
        llm('embed', {
          supportsChat: false,
          createdAt: new Date('2026-10-01T00:00:00Z'),
        }),
        llm('early', { createdAt: new Date('2026-11-01T00:00:00Z') }),
      ],
    });
    const result = await service.ensureAgent('owner-1');
    expect(result.created).toBe(true);
    expect(calls.createAgent).toEqual([
      {
        input: {
          name: RANCHER_AGENT_NAME,
          templateId: RANCHER_TEMPLATE_ID,
          llmCredentialId: 'early',
          createdById: 'owner-1',
        },
        opts: { setup: true },
      },
    ]);
  });

  it('refuses when a model is missing, storage is missing, or both', async () => {
    const noModel = harness({ llms: [] });
    const a = await refusal(noModel.service.ensureAgent('owner-1'));
    expect([a.code, a.missing]).toEqual(['setup_incomplete', ['model']]);

    const noStorage = harness({ settings: {} });
    const b = await refusal(noStorage.service.ensureAgent('owner-1'));
    expect([b.code, b.missing]).toEqual(['setup_incomplete', ['storage']]);

    const neither = harness({ llms: [], settings: {} });
    const c = await refusal(neither.service.ensureAgent('owner-1'));
    expect([c.code, c.missing]).toEqual([
      'setup_incomplete',
      ['model', 'storage'],
    ]);
    for (const h of [noModel, noStorage, neither]) {
      expect(h.calls.createAgent).toEqual([]);
      expect(h.calls.createTemplate).toBe(0);
    }
  });

  it('an embedding-only credential is not a model to create the Rancher with', async () => {
    const { service, calls } = harness({
      llms: [llm('embed', { supportsChat: false, supportsEmbedding: true })],
    });
    const err = await refusal(service.ensureAgent('owner-1'));
    expect([err.code, err.missing]).toEqual(['setup_incomplete', ['model']]);
    expect(calls.createAgent).toEqual([]);
  });

  it('a seed that leaves the template empty refuses, says why, and creates no agent', async () => {
    const { service, calls } = harness({ upload: 'connect ECONNREFUSED 9000' });
    const err = await refusal(service.ensureAgent('owner-1'));
    expect(err.code).toBe('template_seed_failed');
    expect(err.message).toContain('connect ECONNREFUSED 9000');
    expect(calls.createAgent).toEqual([]);
  });

  it('a retry after the storage came back continues from the template', async () => {
    const { service, calls, world } = harness({
      upload: 'connect ECONNREFUSED 9000',
    });
    await refusal(service.ensureAgent('owner-1'));
    world.upload = 'ok';
    const result = await service.ensureAgent('owner-1');
    expect(result.created).toBe(true);
    // The template row was made by the first attempt and is not made again.
    expect(calls.createTemplate).toBe(1);
    expect(calls.createAgent.length).toBe(1);
  });

  it('two overlapping calls create one agent', async () => {
    const { service, calls } = harness({ createDelayMs: 20 });
    const [first, second] = await Promise.all([
      service.ensureAgent('owner-1'),
      service.ensureAgent('owner-1'),
    ]);
    expect(calls.createAgent.length).toBe(1);
    expect(first.agent).toBe(second.agent);
    expect([first.created, second.created].sort()).toEqual([false, true]);
  });

  it('a call after the run finished finds the agent and creates nothing', async () => {
    const { service, calls } = harness();
    await service.ensureAgent('owner-1');
    const again = await service.ensureAgent('owner-1');
    expect(again.created).toBe(false);
    expect(calls.createAgent.length).toBe(1);
  });
});
