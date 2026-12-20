/**
 * The sessions that were ended, remembered for as long as an access token
 * of theirs can still be alive (RANCH-79, FR-036).
 *
 * A console access token is a signed statement and nothing is looked up
 * when it is presented: that is what keeps an ordinary request free of
 * database work. It is also why ending a session used to end nothing until
 * the token ran out. So the ids of ended sessions are kept here, and the
 * places that take a console token ask one question of a `Map`.
 *
 * **Why in the process and not in a table or a cache server.** This
 * installation runs one API process: the chat hub, the conversations and
 * the tool sessions already live in its memory, and a second replica is
 * refused at start for that reason. A set in that one process is seen by
 * every request there is. With more than one process each would know only
 * the sessions it ended itself; whoever takes the API to several processes
 * moves this to something they share, in the same change.
 *
 * **How long an entry lives.** As long as the longest access token issued
 * to the session can: the configured token life, counted from the moment
 * the session ended, plus a minute for clocks. 15 minutes by default, 7
 * days where `JWT_EXPIRES_IN` says 7 days. After that every token of the
 * session has expired by itself and the entry is dropped.
 *
 * **A restart.** The memory is empty after one. `SessionService` fills it
 * again at start from the session rows, which keep `revokedAt` for 30 days,
 * so a token of a session ended before the restart stays refused. When
 * that read fails the start goes on and this memory is known to be
 * incomplete: until the read succeeds, which is tried again in the
 * background, a session it does not know is asked of its own row
 * (`SessionService.wasEnded`). Nothing is let through on a guess.
 */
export class EndedSessions {
  /** Session id to the moment its last token has expired. */
  private readonly until = new Map<string, number>();
  private sweptAt = 0;

  /** `lifeMs`: how long an access token lives, clock allowance included. */
  constructor(readonly lifeMs: number) {}

  /** Remember these sessions as ended at `endedAt`. */
  add(sessionIds: Iterable<string>, endedAt: number = Date.now()): void {
    const until = endedAt + this.lifeMs;
    for (const id of sessionIds) {
      if (!id) continue;
      // A session ends once. Told twice, the later moment is the safe one.
      const known = this.until.get(id);
      if (known === undefined || known < until) this.until.set(id, until);
    }
    this.sweep(Date.now());
  }

  /** Whether this session was ended and a token of it can still be alive. */
  has(sessionId: string, at: number = Date.now()): boolean {
    const until = this.until.get(sessionId);
    return until !== undefined && until > at;
  }

  get size(): number {
    return this.until.size;
  }

  /**
   * Drop what no token can use any more. At most once a minute, from `add`:
   * the map grows only there, so that is where it is kept small.
   */
  private sweep(now: number): void {
    if (now - this.sweptAt < SWEEP_EVERY_MS) return;
    this.sweptAt = now;
    for (const [id, until] of this.until) {
      if (until <= now) this.until.delete(id);
    }
  }
}

const SWEEP_EVERY_MS = 60_000;
