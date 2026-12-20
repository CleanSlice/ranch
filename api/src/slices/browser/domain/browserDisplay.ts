import { ConflictException } from '@nestjs/common';

/**
 * Who holds the pool's display (RANCH-79, A10, interim).
 *
 * The pool image draws every browser it starts on one virtual display, and
 * a view link opens that display with its keyboard and mouse. A link is
 * signed for one session, but what it shows is whatever is on the display.
 * Until the pool has a display per session, the display is held by one
 * person's session at a time:
 *
 * - a session takes the display when it is opened, reset, or given a link;
 * - it holds it for as long as a link of its own can still be opened, so
 *   to the expiry of the last link handed out for it;
 * - while it is held, another person's open, reset and link are refused
 *   with the time to come back. Nothing is started for them;
 * - the same person may move the display to another session of their own.
 *   What a link of theirs could show is theirs either way.
 *
 * The hold is not passed on early when its session is closed or deleted:
 * the link is still out, and the proxy in an image built before this rule
 * honours it until it expires.
 *
 * Kept in memory, on purpose without a column: the recipes run one API
 * process and one pool pod, and a restart of the API also closes every
 * browser it held open. What a restart forgets is a link still out for up
 * to VIEW_LINK_TTL_MS; the proxy of the current image closes that gap with
 * `since` (see `k8s/browser-pool-image/view-rule.mjs`).
 */

/** How long a view link can be opened, and so how long its session holds the display. */
export const VIEW_LINK_TTL_MS = 15 * 60 * 1000;

export const BROWSER_DISPLAY_BUSY = 'BROWSER_DISPLAY_BUSY';

export interface IBrowserDisplayHold {
  userId: string;
  /** The session, as (userId, accountKey) names it: known before its row is. */
  accountKey: string;
  /** Set once the row is known; what to let go of when the display moves on. */
  sessionId?: string;
  /**
   * When this session took the display, in ms. Signed into every link of
   * the hold as `ord`: the proxy honours the session with the latest one.
   * Strictly later for each new hold.
   */
  since: number;
  /** When the last link handed out for it expires. */
  until: number;
}

export interface IBrowserDisplayTaken {
  hold: IBrowserDisplayHold;
  /**
   * The hold this one replaced, when it was for another session: a session
   * of the same person, or anybody's hold that had run out.
   */
  previous: IBrowserDisplayHold | null;
  /** Puts the display back as it was: the open that took it failed. */
  giveBack: () => void;
}

export class BrowserDisplay {
  private held: IBrowserDisplayHold | null = null;
  private lastSince = 0;

  /**
   * Refuses when another person holds the display. Asked before anything
   * is changed for the caller, so that a refusal leaves no trace.
   */
  refuseIfBusy(userId: string, now: number): void {
    const held = this.live(now);
    if (held && !BrowserDisplay.mayTakeOver(held, userId)) {
      throw BrowserDisplay.busy(held, now);
    }
  }

  /**
   * Takes the display for a session and counts a link handed out now.
   * Synchronous, so two requests cannot both find it free.
   */
  take(userId: string, accountKey: string, now: number): IBrowserDisplayTaken {
    this.refuseIfBusy(userId, now);
    const before = this.held;
    const same =
      before !== null &&
      before.until > now &&
      before.userId === userId &&
      before.accountKey === accountKey;
    const hold: IBrowserDisplayHold = same
      ? { ...before, until: now + VIEW_LINK_TTL_MS }
      : {
          userId,
          accountKey,
          since: this.nextSince(now),
          until: now + VIEW_LINK_TTL_MS,
        };
    this.held = hold;
    return {
      hold,
      previous: same ? null : before,
      giveBack: () => {
        if (this.held === hold) this.held = before;
      },
    };
  }

  /**
   * THE ONE PLACE that says who may take a held display from its holder.
   * Today: the holder themselves, for another session of their own. To
   * make a person wait for their own earlier session as well, return
   * `false` here.
   */
  private static mayTakeOver(held: IBrowserDisplayHold, userId: string) {
    return held.userId === userId;
  }

  private live(now: number): IBrowserDisplayHold | null {
    return this.held && this.held.until > now ? this.held : null;
  }

  private nextSince(now: number): number {
    this.lastSince = Math.max(now, this.lastSince + 1);
    return this.lastSince;
  }

  /**
   * The refusal: that the display is in use and until when. Never whose
   * session it is or which account. The time is UTC, written out: the
   * sentence is relayed as it is by the console, by a tool and by an agent,
   * none of which knows the reader's clock.
   */
  private static busy(held: IBrowserDisplayHold, now: number) {
    const minutes = Math.max(1, Math.ceil((held.until - now) / 60_000));
    const retryAt = new Date(held.until);
    const hhmm = retryAt.toISOString().slice(11, 16);
    return new ConflictException({
      statusCode: 409,
      error: 'Conflict',
      code: BROWSER_DISPLAY_BUSY,
      message:
        `Another person is using the shared browser. It shows one browser session at a time, and theirs holds it until ${hhmm} UTC ` +
        `(about ${minutes} ${minutes === 1 ? 'minute' : 'minutes'}), or longer if they are still signing in. ` +
        'Try again after that. Nothing was opened or changed.',
      retryAt: retryAt.toISOString(),
    });
  }
}
