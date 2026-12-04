import { describe, expect, test } from 'bun:test';
import { creationStages, type ICreationFacts } from './creationStages';

const EXPECTED = 60_000;

const facts = (over: Partial<ICreationFacts> = {}): ICreationFacts => ({
  templateReady: false,
  hasAdmin: false,
  inFlight: false,
  error: null,
  agentStatus: null,
  agentStatusReason: null,
  podReady: false,
  online: false,
  elapsedMs: null,
  expectedMs: EXPECTED,
  ...over,
});

const states = (f: ICreationFacts) => creationStages(f).stages.map((s) => s.state);

describe('creationStages', () => {
  test('three stages, in order', () => {
    expect(creationStages(facts()).stages.map((s) => s.id)).toEqual([
      'template',
      'starting',
      'ready',
    ]);
  });

  test('nothing pressed: everything waits', () => {
    const result = creationStages(facts());
    expect(result.stages.map((s) => s.state)).toEqual(['waiting', 'waiting', 'waiting']);
    expect(result.ready).toBe(false);
    expect(result.failed).toBe(false);
    expect(result.overdue).toBe(false);
  });

  test('the call is in flight: the template is being made', () => {
    expect(states(facts({ inFlight: true }))).toEqual(['running', 'waiting', 'waiting']);
  });

  test('the template is in, the call still runs: the Rancher is starting', () => {
    expect(states(facts({ inFlight: true, templateReady: true }))).toEqual([
      'done',
      'running',
      'waiting',
    ]);
  });

  test('the agent exists and its pod is not ready yet: still starting', () => {
    expect(
      states(facts({ templateReady: true, hasAdmin: true, agentStatus: 'deploying' })),
    ).toEqual(['done', 'running', 'waiting']);
  });

  test('the pod is ready: waiting for it to come online', () => {
    expect(
      states(
        facts({ templateReady: true, hasAdmin: true, agentStatus: 'running', podReady: true }),
      ),
    ).toEqual(['done', 'done', 'running']);
  });

  test('online: all done, and ready', () => {
    const result = creationStages(
      facts({ templateReady: true, hasAdmin: true, podReady: true, online: true }),
    );
    expect(result.stages.map((s) => s.state)).toEqual(['done', 'done', 'done']);
    expect(result.ready).toBe(true);
  });

  test('a later fact completes the stages before it', () => {
    // An agent that exists proves the template was made, whatever the file
    // listing says today; an agent online proves its pod started.
    expect(states(facts({ hasAdmin: true }))).toEqual(['done', 'running', 'waiting']);
    expect(states(facts({ hasAdmin: true, online: true }))).toEqual(['done', 'done', 'done']);
  });

  test('online means nothing without an agent', () => {
    expect(creationStages(facts({ online: true })).ready).toBe(false);
  });

  test('a seed that failed fails the first line only, with the reason as received', () => {
    const result = creationStages(
      facts({ error: { code: 'template_seed_failed', message: 'connect ECONNREFUSED 9000' } }),
    );
    expect(result.stages.map((s) => s.state)).toEqual(['failed', 'waiting', 'waiting']);
    expect(result.stages[0]!.reason).toBe('connect ECONNREFUSED 9000');
    expect(result.failed).toBe(true);
  });

  test('any other refusal lands on the first stage that is not done', () => {
    const before = creationStages(
      facts({ error: { code: 'unknown', message: 'Failed to fetch' } }),
    );
    expect(before.stages.map((s) => s.state)).toEqual(['failed', 'waiting', 'waiting']);

    const after = creationStages(
      facts({ templateReady: true, error: { code: 'unknown', message: 'Failed to fetch' } }),
    );
    expect(after.stages.map((s) => s.state)).toEqual(['done', 'failed', 'waiting']);
    expect(after.stages[1]!.reason).toBe('Failed to fetch');
  });

  test('an error is not shown while the retry is in flight', () => {
    expect(
      states(
        facts({ inFlight: true, error: { code: 'template_seed_failed', message: 'x' } }),
      ),
    ).toEqual(['running', 'waiting', 'waiting']);
  });

  test('an agent that failed to start fails the second line, with the server reason', () => {
    const result = creationStages(
      facts({
        templateReady: true,
        hasAdmin: true,
        agentStatus: 'failed',
        agentStatusReason: 'ImagePullBackOff',
      }),
    );
    expect(result.stages.map((s) => s.state)).toEqual(['done', 'failed', 'waiting']);
    expect(result.stages[1]!.reason).toBe('ImagePullBackOff');
  });

  test('an old error does not fail an agent that exists', () => {
    expect(
      states(facts({ hasAdmin: true, error: { code: 'unknown', message: 'x' } })),
    ).toEqual(['done', 'running', 'waiting']);
  });

  test('overdue only past the expected time, while not ready and not failed', () => {
    const starting = { templateReady: true, hasAdmin: true };
    expect(creationStages(facts({ ...starting, elapsedMs: EXPECTED })).overdue).toBe(false);
    expect(creationStages(facts({ ...starting, elapsedMs: EXPECTED + 1 })).overdue).toBe(true);
    expect(
      creationStages(facts({ ...starting, online: true, elapsedMs: EXPECTED * 2 })).overdue,
    ).toBe(false);
    expect(
      creationStages(
        facts({ ...starting, agentStatus: 'failed', elapsedMs: EXPECTED * 2 }),
      ).overdue,
    ).toBe(false);
  });

  test('never overdue while the expected time has not been measured', () => {
    expect(
      creationStages(
        facts({ templateReady: true, hasAdmin: true, elapsedMs: 3_600_000, expectedMs: null }),
      ).overdue,
    ).toBe(false);
  });

  test('never overdue when nobody knows how long it has been', () => {
    expect(
      creationStages(facts({ templateReady: true, hasAdmin: true, elapsedMs: null })).overdue,
    ).toBe(false);
  });
});
