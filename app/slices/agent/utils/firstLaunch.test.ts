import { describe, expect, test } from 'bun:test';
import { inFirstLaunch, launchStepNumber } from './firstLaunch';
import { deriveLaunch, type LaunchFacts } from './launchSteps';

const row = (
  status: string,
  launchContext: 'initial' | 'start' | 'restart' | null,
  firstDeployedAt: string | null = null,
) => ({ status, launchContext, firstDeployedAt });

describe('inFirstLaunch', () => {
  test('the initial launch, on its way or failed', () => {
    expect(inFirstLaunch(row('deploying', 'initial', '2026-12-11T10:00:00Z'), true)).toBe(true);
    expect(inFirstLaunch(row('pending', 'initial'), true)).toBe(true);
    expect(inFirstLaunch(row('failed', 'initial', '2026-12-11T10:00:00Z'), true)).toBe(true);
  });

  test('a row just created, before the server named the launch', () => {
    expect(inFirstLaunch(row('pending', null, null), true)).toBe(true);
  });

  test('over once it runs or is stopped', () => {
    expect(inFirstLaunch(row('running', 'initial', '2026-12-11T10:00:00Z'), true)).toBe(false);
    expect(inFirstLaunch(row('stopped', 'initial', '2026-12-11T10:00:00Z'), true)).toBe(false);
  });

  test('a restart or a later start keeps the chat overlay', () => {
    expect(inFirstLaunch(row('deploying', 'restart', '2026-12-01T10:00:00Z'), true)).toBe(false);
    expect(inFirstLaunch(row('deploying', 'start', '2026-12-01T10:00:00Z'), true)).toBe(false);
  });

  test('not for a reader, whose row has both fields emptied', () => {
    expect(inFirstLaunch(row('deploying', null, null), false)).toBe(false);
  });
});

const facts = (over: Partial<LaunchFacts>): LaunchFacts => ({
  kind: 'initial',
  requestInFlight: false,
  status: 'deploying',
  statusReason: null,
  pod: null,
  hubConnected: false,
  wentDown: true,
  tools: null,
  ...over,
});

describe('launchStepNumber', () => {
  test('the step under way', () => {
    expect(launchStepNumber(deriveLaunch(facts({})))).toEqual({ step: 2, total: 5 });
    const scheduled = deriveLaunch(
      facts({ pod: { phase: 'Pending', ready: false, containerWaitingReason: 'ContainerCreating', superseded: false } }),
    );
    expect(launchStepNumber(scheduled)).toEqual({ step: 3, total: 5 });
  });

  test('the last when done', () => {
    const done = deriveLaunch(facts({ status: 'running', hubConnected: true }));
    expect(done.outcome).toBe('ready');
    expect(launchStepNumber(done)).toEqual({ step: 5, total: 5 });
  });

  test('the step that failed', () => {
    const failed = deriveLaunch(facts({ status: 'failed', statusReason: 'no image' }));
    expect(failed.outcome).toBe('failed');
    expect(launchStepNumber(failed)).toEqual({ step: 2, total: 5 });
  });
});
