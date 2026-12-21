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
 *   What a link of theirs could show is theirs either way;
 * - a person nobody waits behind may keep it by asking for new links. Once
 *   somebody else has asked, their turn ends LONGEST_HOLD_MS after it
 *   began: no new link, the last one runs out, and the display is the
 *   next person's.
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

/**
 * The longest one person keeps the display while somebody else waits: 45
 * minutes, three links. A sign-in with a second factor fits in one link;
 * three leave room for a retry and a second account. It also bounds the
 * wait: the next person gets the display at most one more link later, an
 * hour after the turn began.
 */
export const LONGEST_HOLD_MS = 3 * VIEW_LINK_TTL_MS;

export const BROWSER_DISPLAY_BUSY = 'BROWSER_DISPLAY_BUSY';
export const BROWSER_DISPLAY_TURN_ENDED = 'BROWSER_DISPLAY_TURN_ENDED';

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
  /** When this person's turn began: kept across their own sessions. */
  turnSince: number;
  /** Somebody else asked for the display during this turn. */
  waitedFor: boolean;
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

const hhmm = (ms: number) => new Date(ms).toISOString().slice(11, 16);

export class BrowserDisplay {
  private held: IBrowserDisplayHold | null = null;
  private lastSince = 0;
  /**
   * Whose turn ended with somebody waiting, and until when they stand
   * back: until another person takes the display, or a link's time after
   * it came free with nobody taking it.
   */
  private stoodDown: { userId: string; until: number } | null = null;

  /**
   * Refuses when the caller may not take the display now. Asked before
   * anything is changed for the caller, so that a refusal leaves no trace
   * on their session. It does note that somebody waited.
   */
  refuseIfBusy(userId: string, now: number): void {
    const held = this.live(now);
    if (held && !BrowserDisplay.mayTakeOver(held, userId)) {
      if (held.userId !== userId) held.waitedFor = true;
      throw BrowserDisplay.busy(held, now);
    }
    if (held && held.waitedFor && now >= held.turnSince + LONGEST_HOLD_MS) {
      this.stoodDown = { userId, until: held.until + VIEW_LINK_TTL_MS };
      throw BrowserDisplay.turnEnded(held.until, this.stoodDown.until);
    }
    const stood = this.stoodDown;
    if (!held && stood && stood.userId === userId && now < stood.until) {
      throw BrowserDisplay.turnEnded(null, stood.until);
    }
  }

  /**
   * Takes the display for a session and counts a link handed out now.
   * Synchronous, so two requests cannot both find it free.
   */
  take(userId: string, accountKey: string, now: number): IBrowserDisplayTaken {
    this.refuseIfBusy(userId, now);
    const before = this.held;
    const mine = before !== null && before.until > now ? before : null;
    const same = mine !== null && mine.accountKey === accountKey;
    const hold: IBrowserDisplayHold =
      same && mine
        ? { ...mine, until: now + VIEW_LINK_TTL_MS }
        : {
            userId,
            accountKey,
            since: this.nextSince(now),
            until: now + VIEW_LINK_TTL_MS,
            // Another session of the same person continues their turn.
            turnSince: mine ? mine.turnSince : now,
            waitedFor: mine ? mine.waitedFor : false,
          };
    this.held = hold;
    if (this.stoodDown && this.stoodDown.userId !== userId) {
      this.stoodDown = null;
    }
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

  private static refusal(code: string, message: string, retryAt: number) {
    return new ConflictException({
      statusCode: 409,
      error: 'Conflict',
      code,
      message,
      retryAt: new Date(retryAt).toISOString(),
    });
  }

  /**
   * The refusal for the one who waits: that the display is in use and
   * until when. Never whose session it is or which account. Times are
   * UTC, written out: the sentence is relayed as it is by the console, by
   * a tool and by an agent, none of which knows the reader's clock.
   */
  private static busy(held: IBrowserDisplayHold, now: number) {
    const minutes = Math.max(1, Math.ceil((held.until - now) / 60_000));
    // Now that somebody waits, new links stop LONGEST_HOLD_MS into the
    // turn, and the last of them runs one link's time more.
    const latest = Math.max(
      held.until,
      held.turnSince + LONGEST_HOLD_MS + VIEW_LINK_TTL_MS,
    );
    return BrowserDisplay.refusal(
      BROWSER_DISPLAY_BUSY,
      `Another person is using the shared browser. It shows one browser session at a time, and theirs holds it until ${hhmm(held.until)} UTC ` +
        `(about ${minutes} ${minutes === 1 ? 'minute' : 'minutes'}), or longer if they are still signing in, and no later than ${hhmm(latest)} UTC. ` +
        'Try again after that. Nothing was opened or changed.',
      held.until,
    );
  }

  /**
   * The refusal for the one whose turn ended. `linkUntil` is when their
   * last link runs out, null once it has.
   */
  private static turnEnded(linkUntil: number | null, backAt: number) {
    const minutes = LONGEST_HOLD_MS / 60_000;
    return BrowserDisplay.refusal(
      BROWSER_DISPLAY_TURN_ENDED,
      `You have had the shared browser for ${minutes} minutes and another person is waiting for it, so no new link is given now. ` +
        (linkUntil === null
          ? ''
          : `The link you already have works until ${hhmm(linkUntil)} UTC: finish signing in before then. `) +
        `It is the other person's turn next; ask again after ${hhmm(backAt)} UTC. What you have signed in to so far is kept.`,
      backAt,
    );
  }
}
