import { createHash, randomBytes } from 'crypto';
import {
  Injectable,
  Logger,
  OnApplicationBootstrap,
  OnModuleDestroy,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { accessTokenLifeMs } from '#/user/auth/domain/accessTokenLife';
import { AuthErrorCodes, unauthorized } from '#/user/auth/domain/auth.types';
import { EndedSessions } from './endedSessions';
import { ISessionGateway } from './session.gateway';
import {
  IAccountSessionChange,
  ISessionConfig,
  ISessionCookieOptions,
  ISessionData,
  ISessionIssue,
  SESSION_COOKIE_PATH,
  SESSION_SECRET_BYTES,
  SESSION_SECRET_PREFIX,
  type SessionSurface,
} from './session.types';

const DAY_MS = 86_400_000;
/** Revoked rows are kept this long for diagnostics, then pruned. */
const REVOKED_RETENTION_MS = 30 * DAY_MS;

const DEFAULT_IDLE_DAYS = 7;
const DEFAULT_ABSOLUTE_DAYS = 30;

/** Added to the token life an ended session is remembered for: clocks. */
const ENDED_CLOCK_ALLOWANCE_MS = 60_000;
/**
 * How long an ended session is remembered when `JWT_EXPIRES_IN` cannot be
 * read. The signer refuses such a value, so no token should exist under it;
 * if this reading and the signer ever disagree, remembering too long costs a
 * little memory and remembering too short would let an ended session back
 * in. 30 days is as long as an ended session's row is kept at all.
 */
const ENDED_UNKNOWN_LIFE_MS = REVOKED_RETENTION_MS;
/**
 * When the ended sessions could not be read at start, they are read again
 * after this long, then after twice as long each time, and never further
 * apart than the cap: soon enough that a database that was a second late
 * costs a second of row reads, and seldom enough that one that stays down
 * is not hammered by this as well.
 */
const ENDED_RELOAD_FIRST_MS = 1_000;
const ENDED_RELOAD_MAX_MS = 30_000;

/**
 * What a request is answered when its session can be checked neither in
 * memory nor in the database. Not "the session has ended": that would have
 * a console sign the person out over a database that was late. A 503 says
 * what is true, that the question could not be answered, and what to do.
 */
export function sessionCheckUnavailable(): ServiceUnavailableException {
  return new ServiceUnavailableException({
    code: 'SESSION_CHECK_UNAVAILABLE',
    message:
      'Whether this session is still open could not be checked. Try again in a moment.',
  });
}

type EndedListener = (sessionIds: readonly string[]) => void;

export interface ISessionRefreshResult {
  session: ISessionData;
  cookieMaxAgeSeconds: number;
}

/**
 * Server-side console sessions (research §3.2). The cookie value is an
 * opaque secret; only its SHA-256 is stored, so a database leak cannot hand
 * out live sessions. No rotation on refresh: tabs share one cookie and must
 * not race each other.
 */
@Injectable()
export class SessionService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(SessionService.name);
  /** The ended sessions whose access tokens can still be alive (RANCH-79). */
  private readonly ended: EndedSessions;
  private readonly endedListeners = new Set<EndedListener>();
  /**
   * Whether the sessions ended before this start have been read back. While
   * they have not, the memory holds only what ended since the start, and a
   * session it does not know is asked of its row (`wasEnded`).
   */
  private endedLoaded = false;
  private reloadTimer: ReturnType<typeof setTimeout> | undefined;
  private stopped = false;

  constructor(
    private gateway: ISessionGateway,
    private configService: ConfigService,
  ) {
    const life = accessTokenLifeMs(
      this.configService.get<string>('JWT_EXPIRES_IN'),
    );
    this.ended = new EndedSessions(
      (life ?? ENDED_UNKNOWN_LIFE_MS) + ENDED_CLOCK_ALLOWANCE_MS,
    );
  }

  /**
   * A start, which is also a restart: the memory of ended sessions is empty,
   * and an access token of a session ended an hour ago is still signed and
   * not yet expired. The rows remember (`revokedAt` is kept for 30 days),
   * so the sessions ended within one token life are read back, each with
   * the moment it ended. One query, before the first request is served.
   *
   * A database that cannot be read does not stop the start, and does not
   * let an ended session back in either. The memory is then known to be
   * incomplete (`endedKnown`), every session it does not know is asked of
   * its own row (`wasEnded`), and the read is tried again in the background
   * until it succeeds.
   */
  async onApplicationBootstrap(): Promise<void> {
    if (await this.loadEnded()) return;
    this.loadEndedLater(ENDED_RELOAD_FIRST_MS);
  }

  onModuleDestroy(): void {
    this.stopped = true;
    if (this.reloadTimer) clearTimeout(this.reloadTimer);
  }

  /** Read the ended sessions back from their rows; whether it worked. */
  private async loadEnded(): Promise<boolean> {
    try {
      const since = new Date(Date.now() - this.ended.lifeMs);
      const rows = await this.gateway.findRevokedSince(since);
      for (const row of rows) {
        this.ended.add([row.id], row.endedAt.getTime());
      }
      this.endedLoaded = true;
      if (rows.length > 0) {
        this.logger.log(
          `Sessions ended before this start and still within one access-token life: ${rows.length}. Their tokens stay refused.`,
        );
      }
      return true;
    } catch (err) {
      const kind = err instanceof Error ? err.name : typeof err;
      this.logger.warn(
        `The sessions ended before this start could not be read (${kind}). Until they are, every request that names a session costs one read of that session's row, and the read is tried again.`,
      );
      return false;
    }
  }

  private loadEndedLater(delayMs: number): void {
    if (this.stopped) return;
    this.reloadTimer = setTimeout(() => {
      void this.loadEnded().then((loaded) => {
        if (loaded) {
          this.logger.log(
            'The sessions ended before this start are read. Requests are checked in memory again.',
          );
          return;
        }
        this.loadEndedLater(Math.min(delayMs * 2, ENDED_RELOAD_MAX_MS));
      });
    }, delayMs);
    // Never the reason a stopping process stays up.
    this.reloadTimer.unref?.();
  }

  config(): ISessionConfig {
    return {
      idleDays: this.readDays('SESSION_IDLE_DAYS', DEFAULT_IDLE_DAYS),
      absoluteDays: this.readDays(
        'SESSION_ABSOLUTE_DAYS',
        DEFAULT_ABSOLUTE_DAYS,
      ),
      cookieSecure:
        String(this.configService.get('SESSION_COOKIE_SECURE') ?? 'true')
          .trim()
          .toLowerCase() !== 'false',
    };
  }

  /**
   * `surface`: the console the person is signing in to (CLEAN-236), or null
   * when no console is: the session then backs one access token and can be
   * renewed by nobody.
   */
  async create(
    userId: string,
    surface: SessionSurface | null,
    userAgent?: string | null,
  ): Promise<ISessionIssue> {
    const { idleDays, absoluteDays } = this.config();
    const now = Date.now();
    const secret = this.mint();
    const session = await this.gateway.create({
      userId,
      secretHash: this.hash(secret),
      expiresAt: new Date(now + idleDays * DAY_MS),
      absoluteExpiresAt: new Date(now + absoluteDays * DAY_MS),
      userAgent: userAgent ? userAgent.slice(0, 256) : null,
      surface,
    });
    return {
      sessionId: session.id,
      secret,
      cookieMaxAgeSeconds: this.idleSeconds(idleDays),
    };
  }

  /**
   * Validate the cookie secret and slide the inactivity window. Throws a 401
   * with a `SESSION_*` code; the reasons are separated for logs, but a caller
   * cannot tell "unknown" from "revoked" beyond expired-vs-invalid.
   *
   * `surface` is the console that is renewing. A session made in the other
   * console is not this one's to renew, and neither is one from before a
   * session recorded its console: both are an invalid session, checked
   * before anything about the session is said (CLEAN-236).
   */
  async refresh(
    secret: string,
    surface: SessionSurface,
  ): Promise<ISessionRefreshResult> {
    if (!secret) throw unauthorized(AuthErrorCodes.SessionMissing);
    if (!secret.startsWith(SESSION_SECRET_PREFIX)) {
      throw unauthorized(AuthErrorCodes.SessionInvalid);
    }
    const found = await this.gateway.findByHash(this.hash(secret));
    if (!found || found.surface !== surface) {
      throw unauthorized(AuthErrorCodes.SessionInvalid);
    }
    if (!this.isLive(found)) throw unauthorized(AuthErrorCodes.SessionExpired);

    const { idleDays } = this.config();
    const session = await this.gateway.touch(
      found.id,
      new Date(Date.now() + idleDays * DAY_MS),
    );
    return { session, cookieMaxAgeSeconds: this.idleSeconds(idleDays) };
  }

  /**
   * Revoke the session behind a cookie secret. False when nothing live
   * matched, and a session of the other console is not a match: signing out
   * of one console ends that console's sign-in only (CLEAN-236).
   */
  async revoke(secret: string, surface: SessionSurface): Promise<boolean> {
    if (!secret || !secret.startsWith(SESSION_SECRET_PREFIX)) return false;
    const found = await this.gateway.findByHash(this.hash(secret));
    if (!found || found.revokedAt || found.surface !== surface) return false;
    await this.gateway.revoke(found.id);
    // Signed out means signed out: the access token still in the tab, or
    // copied from it, is refused from now on and not when it runs out.
    this.noteEnded([found.id]);
    return true;
  }

  /**
   * End one session by its id: a sign-in that turned out to have raced a
   * change of its account (RANCH-79). Known as ended from this moment, and
   * whoever listens is told, as for every other way a session ends.
   */
  async end(sessionId: string): Promise<void> {
    if (!sessionId) return;
    await this.gateway.revoke(sessionId);
    this.noteEnded([sessionId]);
  }

  /**
   * End every session of one account, but `exceptSessionId` when it is
   * given (RANCH-79, FR-036). Answers with how many were ended. Each is
   * known as ended from this moment (`isEnded`), and whoever listens
   * (`onEnded`) is told, so its open sockets close.
   */
  async revokeAllForUser(
    userId: string,
    exceptSessionId?: string,
  ): Promise<number> {
    if (!userId) return 0;
    const ended = await this.gateway.revokeAllForUser(userId, exceptSessionId);
    this.noteEnded(ended);
    return ended.length;
  }

  private readonly standingCredentialListeners = new Set<
    (userId: string) => Promise<void>
  >();

  /**
   * Told, and waited for, when an account's standing credentials have to
   * end with its sessions (RANCH-121): the account was deleted or disabled,
   * or was given a new password. A person's client keys are such a
   * credential (`user/mcpConnection`): whoever held the old password may
   * have made one, and a key that outlived the password change would leave
   * them in. The current session is not kept an exception here: a key is
   * never the page the new password was typed on.
   *
   * A role change is not on the list: a credential that reads the role at
   * each use follows it. A listener that fails fails the call, after the
   * change itself is saved, so the operator is told rather than left with a
   * key that still works.
   */
  onStandingCredentialsEnded(
    listener: (userId: string) => Promise<void>,
  ): () => void {
    this.standingCredentialListeners.add(listener);
    return () => this.standingCredentialListeners.delete(listener);
  }

  private async endStandingCredentials(userId: string): Promise<void> {
    for (const listener of this.standingCredentialListeners) {
      await listener(userId);
    }
  }

  /**
   * What a change to an account does to its sessions (RANCH-79, FR-036).
   * The rule is here, once, and both doors call it after the change is
   * saved: the user routes and the user tools.
   *
   * - **Disabled, deleted, or given another role**: every session ends.
   *   The role is written into each access token, so a token from before
   *   the change would go on carrying the old one.
   * - **A new password**: every session ends, except the one the change was
   *   made in when the person changed their own. Whoever knew the old
   *   password is out; the person who has just typed the new one is not
   *   thrown out of the page they typed it on. When somebody else set it,
   *   or the caller's own session is not known, nothing is kept.
   * - **Anything else** (a name, an email): nothing ends.
   *
   * Answers with how many sessions ended.
   */
  async endAfterAccountChange(change: IAccountSessionChange): Promise<number> {
    // Sessions first, standing credentials after (RANCH-121): a session
    // that is still open could make a new key behind a deletion that ran
    // before it. Each half runs whatever the other did, and the first
    // failure is thrown once both have been tried.
    let ended = 0;
    const asError = (e: unknown): Error =>
      e instanceof Error
        ? e
        : new Error('What the account held open could not be ended.');
    let failure: Error | undefined;
    try {
      ended = await this.endSessionsFor(change);
    } catch (e) {
      failure = asError(e);
    }
    if (change.removed || change.disabled || change.password) {
      try {
        await this.endStandingCredentials(change.userId);
      } catch (e) {
        failure ??= asError(e);
      }
    }
    if (failure) throw failure;
    return ended;
  }

  private endSessionsFor(change: IAccountSessionChange): Promise<number> {
    if (change.removed || change.disabled || change.role) {
      return this.revokeAllForUser(change.userId);
    }
    if (!change.password) return Promise.resolve(0);
    const own = change.by?.userId === change.userId;
    return this.revokeAllForUser(
      change.userId,
      own ? change.by?.sessionId || undefined : undefined,
    );
  }

  /**
   * Whether the memory knows this session as ended, with an access token of
   * it possibly still alive. A lookup in memory, no database work. The whole
   * answer only when `endedKnown`; `wasEnded` is the question to ask.
   */
  isEnded(sessionId: string, at: number = Date.now()): boolean {
    return this.ended.has(sessionId, at);
  }

  /**
   * Whether the memory is complete: the sessions ended before this start
   * were read back. True a moment after every ordinary start.
   */
  get endedKnown(): boolean {
    return this.endedLoaded;
  }

  /**
   * Whether this session was ended. Asked by everything that takes a
   * console token as it is: the bearer guard and the chat surface.
   *
   * Answered from memory, at no cost, whenever the memory is complete, and
   * for every session it does know. Only while the read at start has not
   * succeeded is a session the memory does not know looked up: one read by
   * primary key per request, and a session whose row is marked ended, or
   * that has no row, is refused. Every token that names a session names a
   * row (`AuthService` signs no other), and a row leaves the table only
   * after the session is over, so "no row" is never a live session.
   *
   * When that read fails too, nothing is known and nothing is let through:
   * `sessionCheckUnavailable`, a 503.
   */
  async wasEnded(sessionId: string): Promise<boolean> {
    if (this.ended.has(sessionId)) return true;
    if (this.endedLoaded) return false;
    let row: ISessionData | null;
    try {
      row = await this.gateway.findById(sessionId);
    } catch {
      throw sessionCheckUnavailable();
    }
    return row === null || row.revokedAt !== null;
  }

  /**
   * Called with the ids of sessions that have just ended. The chat hub uses
   * it to close the sockets those sessions hold open: an open socket is a
   * request that never ends. Returns the function that stops listening.
   */
  onEnded(listener: EndedListener): () => void {
    this.endedListeners.add(listener);
    return () => this.endedListeners.delete(listener);
  }

  private noteEnded(sessionIds: readonly string[]): void {
    if (sessionIds.length === 0) return;
    this.ended.add(sessionIds);
    for (const listener of this.endedListeners) {
      try {
        listener(sessionIds);
      } catch (err) {
        // The sessions are ended whatever a listener does with the news.
        this.logger.warn(
          `An ended-session listener failed: ${
            err instanceof Error ? err.message : String(err)
          }`,
        );
      }
    }
  }

  /** Bounded housekeeping, run on login (research R7). */
  async pruneForUser(userId: string): Promise<number> {
    const now = Date.now();
    return this.gateway.pruneForUser(userId, {
      absoluteBefore: new Date(now),
      revokedBefore: new Date(now - REVOKED_RETENTION_MS),
    });
  }

  isLive(session: ISessionData, at: number = Date.now()): boolean {
    return (
      session.revokedAt === null &&
      session.expiresAt.getTime() > at &&
      session.absoluteExpiresAt.getTime() > at
    );
  }

  cookieOptions(maxAgeSeconds: number): ISessionCookieOptions {
    return {
      httpOnly: true,
      sameSite: 'lax',
      path: SESSION_COOKIE_PATH,
      secure: this.config().cookieSecure,
      maxAge: maxAgeSeconds * 1000,
    };
  }

  clearCookieOptions(): ISessionCookieOptions {
    return { ...this.cookieOptions(0), maxAge: 0 };
  }

  private mint(): string {
    return `${SESSION_SECRET_PREFIX}${randomBytes(SESSION_SECRET_BYTES).toString('base64url')}`;
  }

  private hash(secret: string): string {
    return createHash('sha256').update(secret).digest('hex');
  }

  private idleSeconds(idleDays: number): number {
    return Math.max(1, Math.round((idleDays * DAY_MS) / 1000));
  }

  private readDays(key: string, fallback: number): number {
    const raw = this.configService.get<string>(key);
    const parsed = raw === undefined || raw === '' ? NaN : Number(raw);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
  }
}
