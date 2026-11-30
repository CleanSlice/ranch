import { hubTurnPhase } from './turnPhase';

describe('hubTurnPhase', () => {
  const none = { awaiting: false, thinking: false, openStreams: 0 };

  it('is null when nothing is open', () => {
    expect(hubTurnPhase(none)).toBeNull();
  });

  it('is waiting when a message is with the agent and nothing came back', () => {
    expect(hubTurnPhase({ ...none, awaiting: true })).toBe('waiting');
  });

  it('is analysing while a step list is open', () => {
    expect(hubTurnPhase({ ...none, awaiting: true, thinking: true })).toBe(
      'analysing',
    );
    expect(hubTurnPhase({ ...none, thinking: true })).toBe('analysing');
  });

  it('is writing while a stream is open, whatever else is', () => {
    expect(
      hubTurnPhase({ awaiting: true, thinking: true, openStreams: 1 }),
    ).toBe('writing');
    expect(hubTurnPhase({ ...none, openStreams: 2 })).toBe('writing');
  });
});
