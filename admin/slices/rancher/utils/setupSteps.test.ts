import { describe, expect, test } from 'bun:test';
import { setupSteps, type ISetupStatusFacts } from './setupSteps';

const status = (over: Partial<ISetupStatusFacts> = {}): ISetupStatusFacts => ({
  hasLlm: false,
  hasS3: false,
  hasAdmin: false,
  ...over,
});

const states = (s: ISetupStatusFacts | null, isOwner = true) =>
  setupSteps(s, isOwner).steps.map((step) => step.state);

describe('setupSteps', () => {
  test('an unknown status claims nothing', () => {
    const progress = setupSteps(null, true);
    expect(progress.steps).toEqual([]);
    expect(progress.finished).toBe(false);
    expect(progress.doneCount).toBe(0);
    expect(progress.total).toBe(3);
    expect(progress.openStepId).toBe(null);
  });

  test('three steps, in order, numbered', () => {
    const progress = setupSteps(status(), true);
    expect(progress.steps.map((step) => step.id)).toEqual(['model', 'storage', 'rancher']);
    expect(progress.steps.map((step) => step.number)).toEqual([1, 2, 3]);
  });

  test('nothing set up: the model is open, storage waits, the Rancher is blocked by both', () => {
    const progress = setupSteps(status(), true);
    expect(progress.steps.map((step) => step.state)).toEqual(['open', 'upcoming', 'blocked']);
    expect(progress.steps[2]!.missing).toEqual(['model', 'storage']);
    expect(progress.openStepId).toBe('model');
    expect(progress.doneCount).toBe(0);
    expect(progress.finished).toBe(false);
  });

  test('a model connected: storage opens, the Rancher names storage', () => {
    const progress = setupSteps(status({ hasLlm: true }), true);
    expect(progress.steps.map((step) => step.state)).toEqual(['done', 'open', 'blocked']);
    expect(progress.steps[2]!.missing).toEqual(['storage']);
    expect(progress.doneCount).toBe(1);
  });

  test('storage set up before the model: the model is still the open one', () => {
    const progress = setupSteps(status({ hasS3: true }), true);
    expect(progress.steps.map((step) => step.state)).toEqual(['open', 'done', 'blocked']);
    expect(progress.steps[2]!.missing).toEqual(['model']);
  });

  test('model and storage done: the Rancher step opens', () => {
    const progress = setupSteps(status({ hasLlm: true, hasS3: true }), true);
    expect(progress.steps.map((step) => step.state)).toEqual(['done', 'done', 'open']);
    expect(progress.steps[2]!.missing).toEqual([]);
    expect(progress.openStepId).toBe('rancher');
    expect(progress.doneCount).toBe(2);
  });

  test('exactly one step is open at a time', () => {
    for (const s of [
      status(),
      status({ hasLlm: true }),
      status({ hasS3: true }),
      status({ hasLlm: true, hasS3: true }),
    ]) {
      expect(states(s).filter((state) => state === 'open').length).toBe(1);
    }
  });

  test('the Rancher exists: finished, nothing open', () => {
    const progress = setupSteps(status({ hasLlm: true, hasS3: true, hasAdmin: true }), true);
    expect(progress.steps.map((step) => step.state)).toEqual(['done', 'done', 'done']);
    expect(progress.finished).toBe(true);
    expect(progress.doneCount).toBe(3);
    expect(progress.openStepId).toBe(null);
  });

  test('a model removed after setup reopens that step only', () => {
    const progress = setupSteps(status({ hasS3: true, hasAdmin: true }), true);
    expect(progress.steps.map((step) => step.state)).toEqual(['open', 'done', 'done']);
    expect(progress.finished).toBe(false);
    expect(progress.doneCount).toBe(2);
  });

  test('somebody who is not the Owner may do the first two steps, never the last', () => {
    expect(states(status(), false)).toEqual(['open', 'upcoming', 'ownerOnly']);
    expect(states(status({ hasLlm: true, hasS3: true }), false)).toEqual([
      'done',
      'done',
      'ownerOnly',
    ]);
    const progress = setupSteps(status({ hasLlm: true, hasS3: true }), false);
    expect(progress.openStepId).toBe(null);
    expect(progress.steps[2]!.missing).toEqual([]);
  });
});
