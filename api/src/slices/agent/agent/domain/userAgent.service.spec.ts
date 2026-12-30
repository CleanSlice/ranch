import { UserRoleTypes } from '#/user/user/domain/user.types';
import type { ITemplateData } from '#/agent/template/domain/template.types';
import { canSeeTemplate } from '#/agent/template/domain/templateVisibility';
import { RANCHER_TEMPLATE_ID } from '#/rancher/domain/rancher.types';
import type { ICreateAgentData, IAgentData } from './agent.types';
import {
  UserAgentService,
  pickModel,
  pickTemplateModel,
} from './userAgent.service';
import { UserAgentError, UserAgentErrorCodes } from './userAgent.types';

const ulla = { userId: 'ulla', role: UserRoleTypes.User };
const anna = { userId: 'anna', role: UserRoleTypes.Admin };
const olga = { userId: 'olga', role: UserRoleTypes.Owner };

function template(
  id: string,
  over: Partial<ITemplateData> = {},
): ITemplateData {
  return {
    id,
    name: `Template ${id}`,
    description: `About ${id}`,
    image: 'img',
    defaultConfig: { persona: id },
    defaultResources: { cpu: '2000m', memory: '2Gi' },
    paddockConfig: {},
    defaultKnowledgeIds: ['kb-1'],
    exampleQuestions: [`What can ${id} do?`],
    useCase: 'support',
    longDescription: `More about ${id}`,
    needs: [`A key for ${id}`],
    sourceUrl: null,
    sourceType: null,
    manifestJson: null,
    version: null,
    skillIds: ['s1', 's2', 's3'],
    mcpServerIds: ['m1'],
    toolAllowlist: null,
    createdById: 'anna',
    audience: 'users',
    createdAt: new Date(0),
    updatedAt: new Date(0),
    ...over,
  } as ITemplateData;
}

const tick = () => new Promise((r) => setTimeout(r, 5));

function world(
  opts: {
    quota?: number;
    free?: number | null;
    /** The model the offered template names (RANCH-64). */
    templateLlm?: string | null;
    templates?: ITemplateData[];
  } = {},
) {
  const templates = opts.templates ?? [
    template('t-offered', { llmCredentialId: opts.templateLlm ?? null }),
    template('t-hidden', { audience: 'private', createdById: 'other' }),
  ];
  const offered = new Set(['t-offered']);
  const agents: IAgentData[] = [];
  const created: ICreateAgentData[] = [];
  let quota = opts.quota ?? 2;
  const free = opts.free === undefined ? 5 : opts.free;

  const templateGateway = {
    findAll: () => Promise.resolve([...templates]),
    findById: (id: string) =>
      Promise.resolve(templates.find((t) => t.id === id) ?? null),
  };
  const visibility = {
    listFor: (caller: never) =>
      Promise.resolve(templates.filter((t) => canSeeTemplate(caller, t))),
    find: (caller: never, id: string) => {
      const t = templates.find((x) => x.id === id);
      return Promise.resolve(
        t && canSeeTemplate(caller, t)
          ? { ok: true, template: t }
          : { ok: false, reason: 'not_found' },
      );
    },
  };
  const templateAccess = {
    offered: () => Promise.resolve(new Set(offered)),
  };
  const ownedBy = (userId: string) =>
    agents.filter((a) => a.createdById === userId).length;
  const quotas = {
    quotaOf: (userId: string) =>
      Promise.resolve({
        quota,
        source: 'role',
        roleQuota: quota,
        owned: ownedBy(userId),
        over: 0,
        version: null,
      }),
  };
  const agentGateway = {
    findAll: () => Promise.resolve([...agents]),
    findAdmin: () => Promise.resolve({ llmCredentialId: 'llm-rancher' }),
  };
  const deploy = {
    createAgent: async (input: ICreateAgentData) => {
      // The insert and the deploy take time: without the lock, a second
      // request would count before this one lands.
      await tick();
      created.push(input);
      const agent = {
        id: `agent-${agents.length + 1}`,
        ...input,
      } as unknown as IAgentData;
      agents.push(agent);
      return agent;
    },
  };
  const status = {
    getCapacity: () =>
      Promise.resolve(free === null ? null : { freeAgentSlots: free }),
  };
  const llms = {
    findAll: () =>
      Promise.resolve([
        {
          id: 'llm-rancher',
          status: 'active',
          supportsChat: true,
          createdAt: new Date(2),
        },
        {
          id: 'llm-template',
          status: 'active',
          supportsChat: true,
          createdAt: new Date(3),
        },
        {
          id: 'llm-failing',
          status: 'error',
          supportsChat: true,
          createdAt: new Date(1),
        },
      ]),
  };
  const service = new UserAgentService(
    templateGateway as never,
    visibility as never,
    templateAccess as never,
    quotas as never,
    agentGateway as never,
    deploy as never,
    status as never,
    llms as never,
  );
  return {
    service,
    agents,
    created,
    offered,
    setQuota: (n: number) => {
      quota = n;
    },
  };
}

async function refusal(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (err) {
    if (err instanceof UserAgentError) return err.code;
    throw err;
  }
  throw new Error('expected a refusal');
}

describe('UserAgentService.create (RANCH-64)', () => {
  it('creates from an offered template: private, the caller as creator, everything from the template', async () => {
    const w = world();
    const agent = await w.service.create(ulla, {
      templateId: 't-offered',
      name: '  My analyst  ',
    });
    expect(agent?.name).toBe('My analyst');
    expect(w.created).toEqual([
      {
        name: 'My analyst',
        templateId: 't-offered',
        llmCredentialId: 'llm-rancher',
        config: { persona: 't-offered' },
        resources: { cpu: '2000m', memory: '2Gi' },
        knowledgeIds: ['kb-1'],
        isPublic: false,
        allowedOrigins: [],
        createdById: 'ulla',
      },
    ]);
  });

  it('a template not offered answers as one that does not exist', async () => {
    const w = world();
    expect(
      await refusal(
        w.service.create(ulla, { templateId: 't-hidden', name: 'x' }),
      ),
    ).toBe(UserAgentErrorCodes.TemplateNotFound);
    expect(
      await refusal(w.service.create(ulla, { templateId: 'nope', name: 'x' })),
    ).toBe(UserAgentErrorCodes.TemplateNotFound);
    expect(w.created).toEqual([]);
  });

  it('a template taken away between the offer and the submit is not found', async () => {
    const w = world();
    const offer = await w.service.offer(ulla);
    expect(offer.templates.map((t) => t.id)).toEqual(['t-offered']);
    w.offered.delete('t-offered');
    expect(
      await refusal(
        w.service.create(ulla, { templateId: 't-offered', name: 'Late' }),
      ),
    ).toBe(UserAgentErrorCodes.TemplateNotFound);
  });

  it('one of the caller’s own names, in any case, is NAME_TAKEN', async () => {
    const w = world({ quota: 5 });
    await w.service.create(ulla, { templateId: 't-offered', name: 'Scout' });
    expect(
      await refusal(
        w.service.create(ulla, { templateId: 't-offered', name: ' scout ' }),
      ),
    ).toBe(UserAgentErrorCodes.NameTaken);
    // Somebody else's agent of that name is no clash.
    await expect(
      w.service.create(anna, { templateId: 't-offered', name: 'Scout' }),
    ).resolves.toBeTruthy();
  });

  it('two concurrent creates at quota − 1: one is created, the other QUOTA_REACHED', async () => {
    const w = world({ quota: 2 });
    await w.service.create(ulla, { templateId: 't-offered', name: 'One' });
    const results = await Promise.allSettled([
      w.service.create(ulla, { templateId: 't-offered', name: 'Two' }),
      w.service.create(ulla, { templateId: 't-offered', name: 'Three' }),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([
      'fulfilled',
      'rejected',
    ]);
    const rejected = results.find(
      (r): r is PromiseRejectedResult => r.status === 'rejected',
    );
    expect((rejected?.reason as UserAgentError).code).toBe(
      UserAgentErrorCodes.QuotaReached,
    );
    expect(w.agents.filter((a) => a.createdById === 'ulla')).toHaveLength(2);
  });

  it('a refusal does not hold the lock for the next request', async () => {
    const w = world({ quota: 1 });
    await w.service.create(ulla, { templateId: 't-offered', name: 'One' });
    expect(
      await refusal(
        w.service.create(ulla, { templateId: 't-offered', name: 'Two' }),
      ),
    ).toBe(UserAgentErrorCodes.QuotaReached);
    w.setQuota(2);
    await expect(
      w.service.create(ulla, { templateId: 't-offered', name: 'Two' }),
    ).resolves.toBeTruthy();
  });

  it('NO_ROOM when the cluster has no free slot; unknown capacity does not refuse', async () => {
    const full = world({ free: 0 });
    expect(
      await refusal(
        full.service.create(ulla, { templateId: 't-offered', name: 'x' }),
      ),
    ).toBe(UserAgentErrorCodes.NoRoom);
    expect(full.created).toEqual([]);

    const unknown = world({ free: null });
    await expect(
      unknown.service.create(ulla, { templateId: 't-offered', name: 'x' }),
    ).resolves.toBeTruthy();
  });

  it('an operator is not counted, but NAME_TAKEN and NO_ROOM still apply', async () => {
    const w = world({ quota: 0 });
    await w.service.create(anna, { templateId: 't-offered', name: 'A' });
    await w.service.create(anna, { templateId: 't-offered', name: 'B' });
    expect(w.created).toHaveLength(2);
    expect(
      await refusal(
        w.service.create(anna, { templateId: 't-offered', name: 'a' }),
      ),
    ).toBe(UserAgentErrorCodes.NameTaken);
    const full = world({ free: 0 });
    expect(
      await refusal(
        full.service.create(anna, { templateId: 't-offered', name: 'C' }),
      ),
    ).toBe(UserAgentErrorCodes.NoRoom);
  });

  it('the agent runs on the model the template names when it is active and can chat', async () => {
    const w = world({ templateLlm: 'llm-template' });
    await w.service.create(ulla, { templateId: 't-offered', name: 'Mine' });
    expect(w.created[0].llmCredentialId).toBe('llm-template');
  });

  it('a template model that is not active, or gone, falls back to the Rancher’s', async () => {
    const failing = world({ templateLlm: 'llm-failing' });
    await failing.service.create(ulla, {
      templateId: 't-offered',
      name: 'Mine',
    });
    expect(failing.created[0].llmCredentialId).toBe('llm-rancher');

    const gone = world({ templateLlm: 'llm-deleted' });
    await gone.service.create(ulla, { templateId: 't-offered', name: 'Mine' });
    expect(gone.created[0].llmCredentialId).toBe('llm-rancher');
  });

  it('refuses an empty name or one longer than 64', async () => {
    const w = world();
    expect(
      await refusal(
        w.service.create(ulla, { templateId: 't-offered', name: '   ' }),
      ),
    ).toBe(UserAgentErrorCodes.NameInvalid);
    expect(
      await refusal(
        w.service.create(ulla, {
          templateId: 't-offered',
          name: 'x'.repeat(65),
        }),
      ),
    ).toBe(UserAgentErrorCodes.NameInvalid);
  });
});

describe('UserAgentService.offer (RANCH-64)', () => {
  it('a User gets the offered templates with counts, and their quota', async () => {
    const w = world({ quota: 2 });
    expect(await w.service.offer(ulla)).toEqual({
      canCreate: true,
      reason: null,
      quota: { quota: 2, owned: 0 },
      hasRoom: true,
      templates: [
        {
          id: 't-offered',
          name: 'Template t-offered',
          description: 'About t-offered',
          useCase: 'support',
          longDescription: 'More about t-offered',
          needs: ['A key for t-offered'],
          exampleQuestions: ['What can t-offered do?'],
          skills: 3,
          mcpServers: 1,
          knowledgeBases: 1,
          cpu: '2000m',
          memory: '2Gi',
          official: true,
        },
      ],
    });
  });

  it('says why the form is closed', async () => {
    expect((await world({ quota: 0 }).service.offer(ulla)).reason).toBe(
      'quota_zero',
    );
    const full = world({ quota: 1 });
    await full.service.create(ulla, { templateId: 't-offered', name: 'One' });
    expect(await full.service.offer(ulla)).toMatchObject({
      canCreate: false,
      reason: 'quota_reached',
      quota: { quota: 1, owned: 1 },
    });
    const none = world();
    none.offered.clear();
    expect(await none.service.offer(ulla)).toMatchObject({
      canCreate: false,
      reason: 'no_templates',
      templates: [],
    });
  });

  it('says there is no room only when the cluster is known to be full (RANCH-156)', async () => {
    const roomFor = async (free: number | null) =>
      (await world({ free }).service.offer(ulla)).hasRoom;
    expect(await roomFor(0)).toBe(false);
    expect(await roomFor(1)).toBe(true);
    expect(await roomFor(null)).toBe(true);
  });

  it('an operator gets the templates they see and no quota', async () => {
    const offer = await world({ quota: 0 }).service.offer(anna);
    expect(offer.quota).toBeNull();
    expect(offer.canCreate).toBe(true);
    expect(offer.templates.map((t) => t.id)).toEqual(['t-offered']);
  });

  it('the Owner is answered as an Admin is: what they see, uncounted, and may build from it', async () => {
    const w = world({ quota: 0 });
    const offer = await w.service.offer(olga);
    expect(offer.quota).toBeNull();
    expect(offer.templates.map((t) => t.id)).toEqual(['t-offered', 't-hidden']);
    await expect(
      w.service.create(olga, { templateId: 't-hidden', name: 'Mine' }),
    ).resolves.toBeTruthy();
  });
});

describe('the Ranch assistant’s own template is nobody’s choice (RANCH-117)', () => {
  const own = (audience: ITemplateData['audience']) =>
    template(RANCHER_TEMPLATE_ID, { audience });

  it.each([
    ['an Administrator', anna],
    ['the Owner', olga],
  ])('alone, it leaves %s nothing to choose', async (_who, caller) => {
    const w = world({ templates: [own('admins')] });
    expect(await w.service.offer(caller)).toEqual({
      canCreate: false,
      reason: 'no_templates',
      quota: null,
      hasRoom: true,
      templates: [],
    });
  });

  it('a User never gets it, also with audience users', async () => {
    const w = world({ templates: [own('users')] });
    w.offered.add(RANCHER_TEMPLATE_ID);
    expect(await w.service.offer(ulla)).toMatchObject({
      canCreate: false,
      reason: 'no_templates',
      templates: [],
    });
  });

  it.each([
    ['a User', ulla],
    ['an Administrator', anna],
    ['the Owner', olga],
  ])('%s cannot create from it', async (_who, caller) => {
    const w = world({ templates: [own('users')] });
    w.offered.add(RANCHER_TEMPLATE_ID);
    await expect(
      w.service.create(caller, {
        templateId: RANCHER_TEMPLATE_ID,
        name: 'Mine',
      }),
    ).rejects.toMatchObject({
      code: UserAgentErrorCodes.TemplateNotFound,
      message: 'Template not found',
    });
    expect(w.created).toEqual([]);
  });
});

describe('pickModel', () => {
  const c = (
    id: string,
    at: number,
    status = 'active',
    supportsChat = true,
  ) => ({
    id,
    status,
    supportsChat,
    createdAt: new Date(at),
  });

  it('the Rancher’s when usable, else the earliest usable, else none', () => {
    expect(pickModel([c('a', 2), c('r', 3)], 'r')).toBe('r');
    expect(pickModel([c('a', 2), c('b', 1), c('r', 3, 'error')], 'r')).toBe(
      'b',
    );
    expect(pickModel([c('e', 1, 'active', false)], null)).toBeNull();
    expect(pickModel([], null)).toBeNull();
  });
});

describe('pickTemplateModel (RANCH-64)', () => {
  const c = (
    id: string,
    at: number,
    status = 'active',
    supportsChat = true,
  ) => ({
    id,
    status,
    supportsChat,
    createdAt: new Date(at),
  });

  it('the template’s when usable, else what pickModel picks', () => {
    const all = [c('a', 1), c('r', 2), c('t', 3)];
    expect(pickTemplateModel(all, 't', 'r')).toBe('t');
    expect(pickTemplateModel(all, null, 'r')).toBe('r');
    expect(pickTemplateModel(all, 'missing', 'r')).toBe('r');
    expect(pickTemplateModel([c('a', 1), c('t', 3, 'error')], 't', null)).toBe(
      'a',
    );
    expect(
      pickTemplateModel([c('a', 1), c('t', 3, 'active', false)], 't', null),
    ).toBe('a');
  });
});
