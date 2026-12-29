import { NotFoundException } from '@nestjs/common';
import { AgentDeployService, submitFailureReason } from './agentDeploy.service';
import { WorkflowService } from '#/workflow/domain/workflow.service';
import { IAgentGateway } from './agent.gateway';
import { IAgentData } from './agent.types';
import { ANSWER_RULE_PATH } from './answerRule';
import { RUNTIME_ACCESS_PATH } from './creatorAccess';
import { IFileGateway } from '#/agent/file/domain';

function makeAgent(overrides: Record<string, unknown> = {}) {
  return {
    id: 'a1',
    name: 'Test agent',
    templateId: 't1',
    status: 'stopped',
    statusReason: null,
    workflowId: null,
    firstDeployedAt: new Date(),
    isAdmin: false,
    ...overrides,
  };
}

function createDeployBed(bridleWarning: string | null) {
  const agentGateway = {
    findById: jest.fn().mockResolvedValue(makeAgent()),
    updateStatus: jest.fn().mockResolvedValue(undefined),
    markDeployStarted: jest.fn().mockResolvedValue(undefined),
    setWorkflowId: jest.fn().mockResolvedValue(undefined),
    setFirstDeployedAt: jest.fn().mockResolvedValue(undefined),
    setStatusReason: jest.fn().mockResolvedValue(undefined),
  };
  const workflowService = {
    submitAgentWorkflow: jest.fn().mockResolvedValue('wf-new'),
    checkBridleSettings: jest.fn().mockResolvedValue(bridleWarning),
    cancelAgentWorkflow: jest.fn().mockResolvedValue(undefined),
  };
  const service = new AgentDeployService(
    agentGateway as never,
    {
      findById: jest
        .fn()
        .mockResolvedValue({ id: 't1', image: 'img', skillIds: [] }),
    } as never,
    workflowService as never,
    { issueAgentServiceToken: jest.fn().mockResolvedValue('tok') } as never,
    {
      resyncFromTemplate: jest.fn(),
      syncSkills: jest.fn(),
      // No rule waits for these starts (RANCH-126).
      read: jest.fn().mockRejectedValue(new NotFoundException()),
    } as never,
    { findByIds: jest.fn().mockResolvedValue([]) } as never,
    { delete: jest.fn() } as never,
    { mark: jest.fn(), clear: jest.fn(), isStale: jest.fn() } as never,
  );
  return { service, agentGateway, workflowService };
}

describe('AgentDeployService bridle settings warning', () => {
  afterEach(() => jest.clearAllMocks());

  test('empty bridle setting → warn reason written, deploy still proceeds', async () => {
    const warning =
      'integrations/bridle_api_key is not set — the agent pod will start without hub credentials and can never come online; set it at /settings/bridle and restart the agent';
    const bed = createDeployBed(warning);

    await bed.service.deploy('a1');

    expect(bed.agentGateway.setStatusReason).toHaveBeenCalledWith(
      'a1',
      warning,
    );
    // Non-blocking: the workflow submit must still happen.
    expect(bed.workflowService.submitAgentWorkflow).toHaveBeenCalledTimes(1);
    expect(bed.agentGateway.setWorkflowId).toHaveBeenCalledWith('a1', 'wf-new');
  });

  test('both settings present → no reason written', async () => {
    const bed = createDeployBed(null);

    await bed.service.deploy('a1');

    expect(bed.agentGateway.setStatusReason).not.toHaveBeenCalled();
    expect(bed.workflowService.submitAgentWorkflow).toHaveBeenCalledTimes(1);
  });
});

// What the consoles are told a launch is (CLEAN-247): the step list shows
// "previous instance stopped" for a restart only, and only the server knows
// what the agent was before the launch.
describe('AgentDeployService launch context', () => {
  afterEach(() => jest.clearAllMocks());

  async function launchContextFor(overrides: Record<string, unknown>) {
    const bed = createDeployBed(null);
    bed.agentGateway.findById.mockResolvedValue(makeAgent(overrides));
    await bed.service.deploy('a1');
    return bed.agentGateway.markDeployStarted.mock.calls[0][1] as string;
  }

  test('never deployed → initial, whatever the status', async () => {
    await expect(
      launchContextFor({ firstDeployedAt: null, status: 'pending' }),
    ).resolves.toBe('initial');
  });

  test.each(['stopped', 'failed'])(
    'deployed before and %s → start: there is no instance to replace',
    async (status) => {
      await expect(launchContextFor({ status })).resolves.toBe('start');
    },
  );

  test.each(['running', 'deploying', 'unreachable', 'pending'])(
    'deployed before and %s → restart',
    async (status) => {
      await expect(launchContextFor({ status })).resolves.toBe('restart');
    },
  );
});

// Who the agent answers (RANCH-126). A running instance writes its own copy
// of the store back about 30 s after a change and when it shuts down, so a
// rule written while the old pod lives is undone by it.
describe('AgentDeployService: a rule that waits for the start', () => {
  const RECORD = JSON.stringify({
    rule: 'everyone',
    chosenAt: '2026-12-29T10:00:00.000Z',
  });
  const LATER_RECORD = JSON.stringify({
    rule: 'let_in',
    chosenAt: '2026-12-29T10:00:05.000Z',
  });
  const PEOPLE = { 'user-1': { userId: 'user-1', status: 'active' } };
  const LATECOMER = {
    'user-late': {
      userId: 'user-late',
      status: 'pending',
      accessCode: 'AAAAAA',
    },
  };
  const POD = { agentId: 'a1', podName: 'agent-a1' };

  function ruleBed(
    opts: {
      files?: Record<string, string>;
      agent?: Record<string, unknown>;
      /** How many reads of the pod list still show the old pod. */
      podSeen?: number;
      /** The store the old instance writes back as it shuts down. */
      shutdownStore?: string;
    } = {},
  ) {
    const order: string[] = [];
    const files: Record<string, string> = { ...opts.files };
    // The row as the database holds it: a start and a stop both move it.
    const row = makeAgent(opts.agent);
    let podSeen = opts.podSeen ?? 0;
    const fileGateway = {
      read: jest.fn(async (_agentId: string, path: string) => {
        if (files[path] === undefined) throw new NotFoundException(path);
        return { path, content: files[path] };
      }),
      saveRaw: jest.fn(async (_agentId: string, path: string, text: string) => {
        order.push(`written ${path}`);
        files[path] = text;
      }),
      delete: jest.fn(async (_agentId: string, path: string) => {
        order.push(`removed ${path}`);
        delete files[path];
      }),
    };
    const pods = {
      delete: jest.fn(async () => {
        order.push('pod removed');
      }),
      resync: jest.fn(async () => {
        order.push('resync');
        return true;
      }),
      list: jest.fn(async () => {
        order.push('pod list');
        if (podSeen-- > 0) return [POD];
        if (opts.shutdownStore !== undefined) {
          files[RUNTIME_ACCESS_PATH] = opts.shutdownStore;
        }
        return [];
      }),
    };
    const agentGateway = {
      findById: jest.fn(async () => ({ ...row })),
      updateStatus: jest.fn(async (_agentId: string, status: string) => {
        row.status = status;
      }),
      markDeployStarted: jest.fn(async () => {
        order.push('stamp');
        row.status = 'deploying';
      }),
      setWorkflowId: jest.fn().mockResolvedValue(undefined),
      setFirstDeployedAt: jest.fn().mockResolvedValue(undefined),
      setStatusReason: jest.fn().mockResolvedValue(undefined),
    };
    const workflowService = {
      submitAgentWorkflow: jest.fn(async () => {
        order.push('submit');
        return 'wf-new';
      }),
      checkBridleSettings: jest.fn().mockResolvedValue(null),
      cancelAgentWorkflow: jest.fn().mockResolvedValue(undefined),
    };
    const auth = { issueAgentServiceToken: jest.fn().mockResolvedValue('tok') };
    const service = new AgentDeployService(
      agentGateway as never,
      {
        findById: jest
          .fn()
          .mockResolvedValue({ id: 't1', image: 'img', skillIds: [] }),
      } as never,
      workflowService as never,
      auth as never,
      fileGateway as never,
      { findByIds: jest.fn().mockResolvedValue([]) } as never,
      pods as never,
      { mark: jest.fn(), clear: jest.fn(), isStale: jest.fn() } as never,
    );
    const store = () =>
      JSON.parse(files[RUNTIME_ACCESS_PATH]) as {
        users: Record<string, { status: string }>;
        strategyOverride?: { name: string };
      };
    return {
      service,
      order,
      files,
      row,
      store,
      fileGateway,
      pods,
      agentGateway,
      auth,
      workflowService,
    };
  }

  /** A deploy run to its end, however long its wait is. */
  async function deployed(bed: ReturnType<typeof ruleBed>) {
    const run = bed.service.deploy('a1');
    await jest.advanceTimersByTimeAsync(60_000);
    await run;
  }

  beforeEach(() => jest.useFakeTimers());
  afterEach(() => {
    jest.useRealTimers();
    jest.clearAllMocks();
  });

  it('with a record: stamp, pod gone, one write with the creator and the rule, record removed, submit', async () => {
    const bed = ruleBed({
      files: {
        [ANSWER_RULE_PATH]: RECORD,
        [RUNTIME_ACCESS_PATH]: JSON.stringify({ users: PEOPLE }),
      },
      agent: { createdById: 'user-creator', status: 'running' },
      podSeen: 2,
      // Somebody got a code in the old instance's last seconds.
      shutdownStore: JSON.stringify({ users: { ...PEOPLE, ...LATECOMER } }),
    });

    await deployed(bed);

    expect(bed.order).toEqual([
      'stamp',
      'pod removed',
      'resync',
      'pod list',
      'resync',
      'pod list',
      'resync',
      'pod list',
      `written ${RUNTIME_ACCESS_PATH}`,
      `removed ${ANSWER_RULE_PATH}`,
      'submit',
    ]);
    expect(bed.pods.delete).toHaveBeenCalledWith('a1');
    expect(bed.store().strategyOverride).toEqual({ name: 'public' });
    expect(bed.store().users['user-1']).toEqual(PEOPLE['user-1']);
    expect(bed.store().users['user-creator'].status).toBe('active');
    // The store is read once the pod is gone: what it wrote back is kept.
    expect(bed.store().users['user-late']).toEqual(LATECOMER['user-late']);
    expect(bed.files[ANSWER_RULE_PATH]).toBeUndefined();
  });

  it('a choice made during the wait is the one written, and its record the one removed', async () => {
    const bed = ruleBed({
      files: { [ANSWER_RULE_PATH]: RECORD },
      agent: { status: 'running' },
      podSeen: 2,
    });

    const run = bed.service.deploy('a1');
    await jest.advanceTimersByTimeAsync(1_000);
    bed.files[ANSWER_RULE_PATH] = LATER_RECORD;
    await jest.advanceTimersByTimeAsync(60_000);
    await run;

    expect(bed.store().strategyOverride).toEqual({ name: 'approval' });
    expect(bed.fileGateway.saveRaw).toHaveBeenCalledTimes(1);
    expect(bed.files[ANSWER_RULE_PATH]).toBeUndefined();
    expect(bed.workflowService.submitAgentWorkflow).toHaveBeenCalledTimes(1);
  });

  it('a stop during the wait holds: nothing is written or submitted, and the record waits', async () => {
    const bed = ruleBed({
      files: { [ANSWER_RULE_PATH]: RECORD },
      agent: { createdById: 'user-creator', status: 'running' },
      podSeen: 2,
    });

    const run = bed.service.deploy('a1');
    await jest.advanceTimersByTimeAsync(1_000);
    await bed.service.stopAgent('a1');
    await jest.advanceTimersByTimeAsync(60_000);
    await run;

    expect(bed.fileGateway.saveRaw).not.toHaveBeenCalled();
    expect(bed.files[ANSWER_RULE_PATH]).toBe(RECORD);
    expect(bed.workflowService.submitAgentWorkflow).not.toHaveBeenCalled();
    expect(bed.row.status).toBe('stopped');
  });

  it('an agent deleted during the wait is not started: no store written, no token, nothing submitted', async () => {
    const bed = ruleBed({
      files: { [ANSWER_RULE_PATH]: RECORD },
      agent: { createdById: 'user-creator', status: 'running' },
      podSeen: 2,
    });

    const run = bed.service.deploy('a1');
    await jest.advanceTimersByTimeAsync(1_000);
    bed.agentGateway.findById.mockResolvedValue(null as never);
    await jest.advanceTimersByTimeAsync(60_000);
    await run;

    expect(bed.fileGateway.saveRaw).not.toHaveBeenCalled();
    expect(bed.auth.issueAgentServiceToken).not.toHaveBeenCalled();
    expect(bed.workflowService.submitAgentWorkflow).not.toHaveBeenCalled();
  });

  it('a pod list that cannot be read never says the pod is gone: no rule is written, the creator is let in, the record is kept', async () => {
    const bed = ruleBed({
      files: { [ANSWER_RULE_PATH]: RECORD },
      agent: { createdById: 'user-creator' },
    });
    bed.pods.resync.mockResolvedValue(false);

    const run = bed.service.deploy('a1');
    await jest.advanceTimersByTimeAsync(34_000);
    expect(bed.fileGateway.saveRaw).not.toHaveBeenCalled();

    await jest.advanceTimersByTimeAsync(2_000);
    await run;

    expect(bed.store().strategyOverride).toBeUndefined();
    expect(bed.store().users['user-creator'].status).toBe('active');
    expect(bed.fileGateway.delete).not.toHaveBeenCalled();
    expect(bed.files[ANSWER_RULE_PATH]).toBe(RECORD);
    expect(bed.workflowService.submitAgentWorkflow).toHaveBeenCalledTimes(1);
  });

  it('a pod still there after 35 s: no rule is written, the creator is let in, the record kept, and the start goes on', async () => {
    const bed = ruleBed({
      files: { [ANSWER_RULE_PATH]: RECORD },
      agent: { createdById: 'user-creator' },
      podSeen: Number.POSITIVE_INFINITY,
    });

    const run = bed.service.deploy('a1');
    await jest.advanceTimersByTimeAsync(34_000);
    expect(bed.fileGateway.saveRaw).not.toHaveBeenCalled();
    expect(bed.workflowService.submitAgentWorkflow).not.toHaveBeenCalled();

    await jest.advanceTimersByTimeAsync(2_000);
    await run;

    expect(bed.store().strategyOverride).toBeUndefined();
    expect(bed.store().users['user-creator'].status).toBe('active');
    expect(bed.fileGateway.saveRaw).toHaveBeenCalledTimes(1);
    expect(bed.fileGateway.delete).not.toHaveBeenCalled();
    expect(bed.files[ANSWER_RULE_PATH]).toBe(RECORD);
    expect(bed.workflowService.submitAgentWorkflow).toHaveBeenCalledTimes(1);
  });

  it('no record: no wait, no pod removed, and the creator is written before the stamp, as before', async () => {
    jest.useRealTimers();
    const bed = ruleBed({ agent: { createdById: 'user-creator' } });

    await bed.service.deploy('a1');

    expect(bed.order).toEqual([
      `written ${RUNTIME_ACCESS_PATH}`,
      'stamp',
      'submit',
    ]);
    expect(bed.pods.delete).not.toHaveBeenCalled();
    expect(bed.pods.resync).not.toHaveBeenCalled();
    expect(bed.pods.list).not.toHaveBeenCalled();
    expect(bed.store().strategyOverride).toBeUndefined();
  });

  it.each([
    ['the Ranch assistant', { isAdmin: true, createdById: 'user-owner' }],
    ['an agent with no creator', { createdById: null }],
  ])('%s gets the rule too, and nobody is let in', async (_who, agent) => {
    const bed = ruleBed({ files: { [ANSWER_RULE_PATH]: RECORD }, agent });

    await deployed(bed);

    expect(bed.store()).toEqual({
      users: {},
      strategyOverride: { name: 'public' },
    });
    expect(bed.files[ANSWER_RULE_PATH]).toBeUndefined();
  });

  it('a store that is not JSON is left alone, and the record waits for the next start', async () => {
    const bed = ruleBed({
      files: { [ANSWER_RULE_PATH]: RECORD, [RUNTIME_ACCESS_PATH]: 'not json' },
    });

    await deployed(bed);

    expect(bed.fileGateway.saveRaw).not.toHaveBeenCalled();
    expect(bed.files[RUNTIME_ACCESS_PATH]).toBe('not json');
    expect(bed.files[ANSWER_RULE_PATH]).toBe(RECORD);
    expect(bed.workflowService.submitAgentWorkflow).toHaveBeenCalledTimes(1);
  });

  it('looking for the record never stops a start', async () => {
    jest.useRealTimers();
    const bed = ruleBed();
    bed.fileGateway.read.mockRejectedValue(new Error('s3 is down'));

    await bed.service.deploy('a1');

    expect(bed.pods.delete).not.toHaveBeenCalled();
    expect(bed.workflowService.submitAgentWorkflow).toHaveBeenCalledTimes(1);
  });

  it('a write that fails never stops a start either, and the record is kept', async () => {
    const bed = ruleBed({ files: { [ANSWER_RULE_PATH]: RECORD } });
    bed.fileGateway.saveRaw.mockRejectedValue(new Error('s3 is down'));

    await deployed(bed);

    expect(bed.files[ANSWER_RULE_PATH]).toBe(RECORD);
    expect(bed.workflowService.submitAgentWorkflow).toHaveBeenCalledTimes(1);
  });
});

describe('WorkflowService.checkBridleSettings', () => {
  function createWorkflowService(values: Record<string, string | undefined>) {
    const settingGateway = {
      findByKey: jest
        .fn()
        .mockImplementation((group: string, name: string) =>
          Promise.resolve(
            values[name] === undefined ? null : { value: values[name] },
          ),
        ),
    };
    const service = new WorkflowService(
      { submit: jest.fn(), previewEnv: jest.fn(), cancel: jest.fn() } as never,
      settingGateway as never,
    );
    return { service, settingGateway };
  }

  test('returns a warning naming the first empty key', async () => {
    const { service } = createWorkflowService({
      bridle_url: 'http://hub/ws/agent',
      bridle_api_key: '',
    });
    const warning = await service.checkBridleSettings();
    expect(warning).toContain('integrations/bridle_api_key');
    expect(warning).toContain('/settings/bridle');
    expect(warning).toContain('restart the agent');
  });

  test('returns a warning when the setting row is missing entirely', async () => {
    const { service } = createWorkflowService({
      bridle_api_key: 'secret',
    });
    const warning = await service.checkBridleSettings();
    expect(warning).toContain('integrations/bridle_url');
  });

  test('returns null when both settings are set in the DB', async () => {
    const { service } = createWorkflowService({
      bridle_url: 'http://hub/ws/agent',
      bridle_api_key: 'secret',
    });
    await expect(service.checkBridleSettings()).resolves.toBeNull();
  });
});

const agent = (over: Partial<IAgentData> = {}): IAgentData =>
  ({
    id: 'agent-new',
    templateId: 'tpl-1',
    workflowId: null,
    isAdmin: false,
    ...over,
  }) as IAgentData;

// Mocks live on a plain record (not behind the gateway abstract types) so
// expect(mocks.x) doesn't trip @typescript-eslint/unbound-method.
function build(over: { seedFromTemplate?: jest.Mock; findAdmin?: jest.Mock }) {
  const mocks = {
    create: jest.fn().mockResolvedValue(agent()),
    findById: jest.fn().mockResolvedValue(agent()),
    findAdmin: over.findAdmin ?? jest.fn().mockResolvedValue(null),
    setAdmin: jest.fn().mockResolvedValue(agent()),
    seedFromTemplate: over.seedFromTemplate ?? jest.fn().mockResolvedValue(3),
  };
  const agents = {
    create: mocks.create,
    findById: mocks.findById,
    findAdmin: mocks.findAdmin,
    setAdmin: mocks.setAdmin,
  } as unknown as IAgentGateway;
  const files = {
    seedFromTemplate: mocks.seedFromTemplate,
  } as unknown as IFileGateway;

  const service = new AgentDeployService(
    agents,
    {} as never, // templateGateway — unused by createAgent
    {} as never, // workflowService — reached only via mocked methods below
    {} as never, // authService
    files,
    {} as never, // skillGateway
    {} as never, // podGateway
    {} as never, // deployTracker
  );
  // createAgent orchestrates; the heavy submethods have their own flows.
  const deploy = jest
    .spyOn(service, 'deploy')
    .mockResolvedValue(undefined as never);
  const syncSkills = jest
    .spyOn(service, 'syncSkillsFromTemplate')
    .mockResolvedValue(undefined as never);
  const detach = jest
    .spyOn(service, 'detachAndCancelWorkflow')
    .mockResolvedValue(undefined as never);
  return { service, mocks, deploy, syncSkills, detach };
}

describe('AgentDeployService.createAgent', () => {
  it('creates, seeds template files, syncs skills, deploys — in order', async () => {
    const { service, mocks, deploy, syncSkills } = build({});
    const result = await service.createAgent({
      name: 'a',
      templateId: 'tpl-1',
    });

    expect(mocks.create).toHaveBeenCalledWith({
      name: 'a',
      templateId: 'tpl-1',
    });
    expect(mocks.seedFromTemplate).toHaveBeenCalledWith('agent-new', 'tpl-1');
    // The creator rides along for the limits of a User's own agent
    // (RANCH-71); this agent has none recorded.
    expect(syncSkills).toHaveBeenCalledWith('agent-new', 'tpl-1', undefined);
    expect(deploy).toHaveBeenCalledWith('agent-new');
    expect(result).toEqual(agent());
    // seed must precede deploy — the pod pulls S3 at boot.
    const seedOrder = mocks.seedFromTemplate.mock.invocationCallOrder[0];
    const deployOrder = deploy.mock.invocationCallOrder[0];
    expect(seedOrder).toBeLessThan(deployOrder);
  });

  it('survives a failing template seed (best-effort) and still deploys', async () => {
    const { service, deploy } = build({
      seedFromTemplate: jest.fn().mockRejectedValue(new Error('s3 down')),
    });
    await expect(
      service.createAgent({ name: 'a', templateId: 'tpl-1' }),
    ).resolves.toEqual(agent());
    expect(deploy).toHaveBeenCalledWith('agent-new');
  });

  it('does not touch admin flags when isAdmin is not requested', async () => {
    const { service, mocks } = build({});
    await service.createAgent({ name: 'a', templateId: 'tpl-1' });
    expect(mocks.findAdmin).not.toHaveBeenCalled();
    expect(mocks.setAdmin).not.toHaveBeenCalled();
  });

  it('created as the assistant: seeded, no flag and no pod; the promotion sets the flag and starts it (RANCH-79)', async () => {
    const { service, mocks, deploy, syncSkills } = build({});
    const result = await service.createAgent(
      { name: 'a', templateId: 'tpl-1' },
      { asAssistant: true },
    );

    expect(mocks.seedFromTemplate).toHaveBeenCalledWith('agent-new', 'tpl-1');
    expect(syncSkills).toHaveBeenCalledWith('agent-new', 'tpl-1', undefined);
    expect(mocks.setAdmin).not.toHaveBeenCalled();
    expect(deploy).not.toHaveBeenCalled();
    expect(result).toEqual(agent());
  });
});

describe('submitFailureReason (RANCH-113)', () => {
  // What Node's fetch throws when nothing listens on the port.
  const refused = Object.assign(new TypeError('fetch failed'), {
    cause: { code: 'ECONNREFUSED' },
  });

  it('tells a run from source that its cluster is down and what to run', () => {
    expect(submitFailureReason(refused, {})).toContain('ranch dev');
  });

  it('stays generic in a released build and for any other failure', () => {
    expect(submitFailureReason(refused, { RANCH_VERSION: '0.3.203' })).toBe(
      'workflow submit failed',
    );
    expect(submitFailureReason(new Error('http://argo: 500'), {})).toBe(
      'workflow submit failed',
    );
  });
});
