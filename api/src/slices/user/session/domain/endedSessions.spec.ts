import { EndedSessions } from './endedSessions';

const MINUTE = 60_000;
const DAY = 86_400_000;

describe('EndedSessions — the memory of ended sessions (RANCH-79)', () => {
  afterEach(() => jest.useRealTimers());

  it('knows a session it was told about, and no other', () => {
    const ended = new EndedSessions(15 * MINUTE);

    ended.add(['session-1', 'session-2']);

    expect(ended.has('session-1')).toBe(true);
    expect(ended.has('session-2')).toBe(true);
    expect(ended.has('session-3')).toBe(false);
  });

  it('keeps an entry for the token life it was given, counted from the end of the session', () => {
    const ended = new EndedSessions(7 * DAY);
    const endedAt = Date.now();

    ended.add(['session-1'], endedAt);

    expect(ended.has('session-1', endedAt + 6 * DAY)).toBe(true);
    expect(ended.has('session-1', endedAt + 7 * DAY - 1)).toBe(true);
    expect(ended.has('session-1', endedAt + 7 * DAY)).toBe(false);
  });

  it('forgets after 15 minutes when that is the token life', () => {
    const ended = new EndedSessions(15 * MINUTE);
    const endedAt = Date.now();

    ended.add(['session-1'], endedAt);

    expect(ended.has('session-1', endedAt + 14 * MINUTE)).toBe(true);
    expect(ended.has('session-1', endedAt + 15 * MINUTE)).toBe(false);
  });

  it('keeps the later moment when a session is told twice', () => {
    const ended = new EndedSessions(15 * MINUTE);
    const first = Date.now();

    ended.add(['session-1'], first + 10 * MINUTE);
    ended.add(['session-1'], first);

    expect(ended.has('session-1', first + 20 * MINUTE)).toBe(true);
  });

  it('drops what no token can use any more, so it does not grow for ever', () => {
    jest.useFakeTimers();
    jest.setSystemTime(Date.parse('2026-12-01T10:00:00.000Z'));
    const ended = new EndedSessions(15 * MINUTE);
    ended.add(Array.from({ length: 500 }, (_, i) => `old-${i}`));
    expect(ended.size).toBe(500);

    jest.setSystemTime(Date.parse('2026-12-01T10:16:00.000Z'));
    ended.add(['session-new']);

    expect(ended.size).toBe(1);
    expect(ended.has('session-new')).toBe(true);
  });

  it('ignores an empty id', () => {
    const ended = new EndedSessions(15 * MINUTE);

    ended.add(['']);

    expect(ended.size).toBe(0);
    expect(ended.has('')).toBe(false);
  });
});
