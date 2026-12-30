import { Subject } from 'rxjs';
import {
  AgentStatusService,
  AgentStatusStreamMessage,
} from './agentStatus.service';
import { IAgentData } from './agent.types';
import { IAgentPodStatus } from '#/agent/pod/domain/pod.types';

const BASE_NOW = 1_756_000_000_000;

function makeAgent(overrides: Partial<IAgentData> = {}): IAgentData {
  return {
    id: 'a1',
    name: 'Test agent',
    templateId: 't1',
    llmCredentialId: null,
    status: 'running',
    statusReason: null,
    workflowId: 'wf1',
    firstDeployedAt: new Date(BASE_NOW - 60 * 60_000),
    // Old enough to be far outside the 5-minute deploy grace window.
    lastDeployStartedAt: new Date(BASE_NOW - 60 * 60_000),
    lastPullAt: null,
    lastSyncAt: null,
    launchContext: 'restart',
    config: {},
    resources: { cpu: '1', memory: '1Gi' },
    debugEnabled: false,
    isPublic: false,
    isFeatured: false,
    allowedOrigins: [],
    knowledgeIds: [],
    isAdmin: false,
    pinned: false,
    createdById: null,
    runtimeCapabilities: [],
    createdAt: new Date(BASE_NOW - 120 * 60_000),
    updatedAt: new Date(BASE_NOW - 60 * 60_000),
    ...overrides,
  };
}

function makePod(overrides: Partial<IAgentPodStatus> = {}): IAgentPodStatus {
  return {
    agentId: 'a1',
    podName: 'agent-a1',
    phase: 'Running',
    ready: true,
    restartCount: 0,
    startedAt: new Date(BASE_NOW - 30 * 60_000).toISOString(),
    terminating: false,
    lastTerminationReason: null,
    containerWaitingReason: null,
    message: null,
    observedAt: new Date(BASE_NOW).toISOString(),
    ...overrides,
  } as IAgentPodStatus;
}

interface ITestBed {
  service: AgentStatusService;
  agentGateway: {
    findAll: jest.Mock;
    findById: jest.Mock;
    updateStatus: jest.Mock;
    setStatusReason: jest.Mock;
  };
  podGateway: {
    list: jest.Mock;
    resync: jest.Mock;
    events$: jest.Mock;
  };
  bridleGateway: {
    isAgentConnected: jest.Mock;
    agentEvents$: jest.Mock;
  };
  deployTracker: { mark: jest.Mock; clear: jest.Mock; isStale: jest.Mock };
  apiInstances: { liveCount: jest.Mock };
  toolSummaries: Map<string, 'connecting' | 'limited'>;
  toolChanges: Subject<string>;
}

function createTestBed(
  agents: IAgentData[],
  pods: IAgentPodStatus[],
): ITestBed {
  const agentGateway = {
    findAll: jest.fn().mockResolvedValue(agents),
    findById: jest
      .fn()
      .mockImplementation((id: string) =>
        Promise.resolve(agents.find((a) => a.id === id) ?? null),
      ),
    updateStatus: jest.fn().mockResolvedValue(undefined),
    setStatusReason: jest.fn().mockResolvedValue(undefined),
    setLastPullAt: jest.fn().mockResolvedValue(undefined),
  };
  const podGateway = {
    list: jest.fn().mockResolvedValue(pods),
    resync: jest.fn().mockResolvedValue(undefined),
    events$: jest.fn().mockReturnValue(new Subject()),
  };
  const bridleGateway = {
    isAgentConnected: jest.fn().mockReturnValue(false),
    agentConnectedSince: jest.fn().mockReturnValue(null),
    agentEvents$: jest.fn().mockReturnValue(new Subject()),
  };
  const deployTracker = {
    mark: jest.fn(),
    clear: jest.fn(),
    isStale: jest.fn().mockReturnValue(false),
    isFromBeforeDeploy: jest.fn().mockReturnValue(false),
  };
  const agentDeployService = { deploy: jest.fn() };
  const apiInstances = { liveCount: jest.fn().mockResolvedValue(1) };
  const toolSummaries = new Map<string, 'connecting' | 'limited'>();
  const toolChanges = new Subject<string>();
  const toolState = {
    summary: jest.fn((id: string) => toolSummaries.get(id) ?? null),
    changes$: jest.fn().mockReturnValue(toolChanges),
    clear: jest.fn(),
  };

  const service = new AgentStatusService(
    agentGateway as never,
    podGateway as never,
    agentDeployService as never,
    deployTracker as never,
    bridleGateway as never,
    apiInstances as never,
    toolState as never,
  );
  return {
    service,
    agentGateway,
    podGateway,
    bridleGateway,
    deployTracker,
    apiInstances,
    toolSummaries,
    toolChanges,
  };
}

function sweep(service: AgentStatusService): Promise<string[]> {
  return (
    service as unknown as {
      detectDrift(reason: 'startup' | 'periodic'): Promise<string[]>;
    }
  ).detectDrift('periodic');
}

describe('AgentStatusService bridle connectivity', () => {
  let nowSpy: jest.SpyInstance<number, []>;
  let now: number;

  beforeEach(() => {
    now = BASE_NOW;
    nowSpy = jest.spyOn(Date, 'now').mockImplementation(() => now);
  });

  afterEach(() => {
    nowSpy.mockRestore();
    jest.clearAllMocks();
  });

  test('demotes running agent to unreachable after the grace window', async () => {
    const bed = createTestBed([makeAgent()], [makePod()]);

    await sweep(bed.service); // first observation — starts the window
    expect(bed.agentGateway.updateStatus).not.toHaveBeenCalled();

    now += 61_000;
    await sweep(bed.service);
    expect(bed.agentGateway.updateStatus).toHaveBeenCalledTimes(1);
    const [id, status, , reason] = bed.agentGateway.updateStatus.mock.calls[0];
    expect(id).toBe('a1');
    expect(status).toBe('unreachable');
    expect(reason).toContain('bridle hub');
    expect(reason).toContain('/settings/bridle');
  });

  test('with another copy of the API alive, the hub is not trusted: no unreachable, no window (CLEAN-140)', async () => {
    const bed = createTestBed([makeAgent()], [makePod()]);
    bed.apiInstances.liveCount.mockResolvedValue(2);
    const warn = jest
      .spyOn(
        (bed.service as unknown as { logger: { warn: jest.Mock } }).logger,
        'warn',
      )
      .mockImplementation(() => undefined);

    await sweep(bed.service);
    now += 61_000;
    await sweep(bed.service);
    now += 61_000;
    await sweep(bed.service);
    expect(bed.agentGateway.updateStatus).not.toHaveBeenCalled();
    // Said once, not once per sweep.
    const replicaWarnings = warn.mock.calls.filter(([m]) =>
      String(m).includes('copies of the API'),
    );
    expect(replicaWarnings).toHaveLength(1);
    expect(String(replicaWarnings[0][0])).toContain('2 copies');

    // Alone again: the window starts from scratch, it does not fire at once
    // on account of the minutes the agent spent on the other copy.
    bed.apiInstances.liveCount.mockResolvedValue(1);
    await sweep(bed.service);
    expect(bed.agentGateway.updateStatus).not.toHaveBeenCalled();
    now += 61_000;
    await sweep(bed.service);
    expect(bed.agentGateway.updateStatus).toHaveBeenCalledTimes(1);
    expect(bed.agentGateway.updateStatus.mock.calls[0][1]).toBe('unreachable');
  });

  test('with another copy alive, a vanished pod is still a failure (shared truth)', async () => {
    const bed = createTestBed([makeAgent()], []);
    bed.apiInstances.liveCount.mockResolvedValue(2);
    jest
      .spyOn(
        (bed.service as unknown as { logger: { warn: jest.Mock } }).logger,
        'warn',
      )
      .mockImplementation(() => undefined);

    await sweep(bed.service);
    expect(bed.agentGateway.updateStatus).toHaveBeenCalledTimes(1);
    expect(bed.agentGateway.updateStatus.mock.calls[0][1]).toBe('failed');
    expect(bed.agentGateway.updateStatus.mock.calls[0][3]).toBe(
      'agent pod disappeared',
    );
  });

  test('does not demote while still inside the grace window', async () => {
    const bed = createTestBed([makeAgent()], [makePod()]);

    await sweep(bed.service);
    now += 30_000;
    await sweep(bed.service);
    expect(bed.agentGateway.updateStatus).not.toHaveBeenCalled();
  });

  test('does not demote while inside the deploy grace period', async () => {
    const agent = makeAgent({
      lastDeployStartedAt: new Date(BASE_NOW - 60_000), // 1 min ago
    });
    const bed = createTestBed([agent], [makePod()]);

    await sweep(bed.service);
    now += 61_000;
    await sweep(bed.service);
    expect(bed.agentGateway.updateStatus).not.toHaveBeenCalled();
  });

  test('leaves stopped agents untouched even with a live pod and no hub connection', async () => {
    const bed = createTestBed([makeAgent({ status: 'stopped' })], [makePod()]);

    await sweep(bed.service);
    now += 61_000;
    await sweep(bed.service);
    expect(bed.agentGateway.updateStatus).not.toHaveBeenCalled();
  });

  test('bridle registration promotes unreachable back to running and clears the window', async () => {
    const bed = createTestBed([makeAgent({ status: 'unreachable' })], []);
    const internal = bed.service as unknown as {
      bridleDownSince: Map<string, number>;
      markRunningFromBridle(agentId: string): Promise<void>;
    };
    internal.bridleDownSince.set('a1', BASE_NOW - 10_000);

    await internal.markRunningFromBridle('a1');

    expect(bed.agentGateway.updateStatus).toHaveBeenCalledWith(
      'a1',
      'running',
      'wf1',
    );
    expect(internal.bridleDownSince.has('a1')).toBe(false);
  });

  test('pod Running+Ready does NOT promote an unreachable agent', async () => {
    const bed = createTestBed([makeAgent({ status: 'unreachable' })], []);
    const internal = bed.service as unknown as {
      reconcileDbStatus(pod: IAgentPodStatus): Promise<void>;
    };

    await internal.reconcileDbStatus(makePod());

    expect(bed.agentGateway.updateStatus).not.toHaveBeenCalled();
  });

  test('unreachable agent whose pod disappears is marked failed', async () => {
    const bed = createTestBed([makeAgent({ status: 'unreachable' })], []);

    await sweep(bed.service);

    expect(bed.agentGateway.updateStatus).toHaveBeenCalledWith(
      'a1',
      'failed',
      'wf1',
      'agent pod disappeared',
    );
  });

  // The sweep's DB-only transitions have no pod or hub event behind them. If
  // the stream stays silent, a list keeps showing 'deploying' for an agent
  // nobody has open while its detail view (which polls) already says 'failed'.
  test('startup timeout on an agent nobody has open reaches the status stream', async () => {
    const agents = [
      makeAgent({ id: 'a1' }),
      makeAgent({ id: 'a2', name: 'Stuck', status: 'deploying' }),
    ];
    const bed = createTestBed(agents, [makePod({ agentId: 'a1' })]);
    bed.bridleGateway.isAgentConnected.mockImplementation(
      (id: string) => id === 'a1',
    );
    bed.agentGateway.updateStatus.mockImplementation(
      (id: string, status: IAgentData['status'], _wf, reason?: string) => {
        const row = agents.find((a) => a.id === id);
        if (row) Object.assign(row, { status, statusReason: reason ?? null });
        return Promise.resolve(row);
      },
    );

    const frames: AgentStatusStreamMessage[] = [];
    const sub = bed.service.stream$().subscribe((msg) => frames.push(msg));
    await sweep(bed.service);
    await new Promise((resolve) => setImmediate(resolve));
    sub.unsubscribe();

    const events = frames.filter((f) => f.type === 'event');
    expect(events).toHaveLength(1);
    expect(events[0].payload).toMatchObject({
      eventType: 'modified',
      status: {
        agent: {
          id: 'a2',
          status: 'failed',
          statusReason:
            'startup did not produce a running agent within 5 minutes',
        },
        pod: null,
        bridleConnected: false,
      },
    });
  });

  test('notifyStatusChanged pushes the current row for writes made elsewhere', async () => {
    const bed = createTestBed([makeAgent({ status: 'failed' })], []);

    const frames: AgentStatusStreamMessage[] = [];
    const sub = bed.service.stream$().subscribe((msg) => frames.push(msg));
    bed.service.notifyStatusChanged('a1');
    await new Promise((resolve) => setImmediate(resolve));
    sub.unsubscribe();

    const events = frames.filter((f) => f.type === 'event');
    expect(events).toHaveLength(1);
    expect(events[0].payload).toMatchObject({
      status: { agent: { id: 'a1', status: 'failed' } },
    });
  });

  test('snapshot carries live bridleConnected per agent', async () => {
    const bed = createTestBed(
      [makeAgent({ id: 'a1' }), makeAgent({ id: 'a2', name: 'Second' })],
      [makePod({ agentId: 'a1' })],
    );
    bed.bridleGateway.isAgentConnected.mockImplementation(
      (id: string) => id === 'a1',
    );

    const snapshot = await bed.service.snapshot();

    expect(snapshot).toHaveLength(2);
    expect(snapshot.find((s) => s.agent.id === 'a1')?.bridleConnected).toBe(
      true,
    );
    expect(snapshot.find((s) => s.agent.id === 'a2')?.bridleConnected).toBe(
      false,
    );
  });
});

describe('AgentStatusService — the tool summary travels with the status (CLEAN-245)', () => {
  test('a snapshot says it for each agent', async () => {
    const bed = createTestBed(
      [makeAgent(), makeAgent({ id: 'a2' })],
      [makePod()],
    );
    bed.toolSummaries.set('a1', 'limited');

    const snapshot = await bed.service.snapshot();

    expect(snapshot.map((s) => [s.agent.id, s.tools])).toEqual([
      ['a1', 'limited'],
      ['a2', null],
    ]);
  });

  test('a change of the summary is an event on the stream, with no pod or hub event behind it', async () => {
    const bed = createTestBed([makeAgent()], [makePod()]);
    await bed.service.onModuleInit();
    const events: Array<'connecting' | 'limited' | null | undefined> = [];
    const sub = bed.service.stream$().subscribe((msg) => {
      if (msg.type === 'event') events.push(msg.payload.status.tools);
    });
    await new Promise((resolve) => setImmediate(resolve));

    bed.toolSummaries.set('a1', 'connecting');
    bed.toolChanges.next('a1');
    await new Promise((resolve) => setImmediate(resolve));

    expect(events).toEqual(['connecting']);
    sub.unsubscribe();
    bed.service.onModuleDestroy();
  });
});
