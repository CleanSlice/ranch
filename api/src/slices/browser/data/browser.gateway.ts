import {
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '#/setup/prisma';
import {
  BrowserSessionStatusTypes,
  IBrowserGateway,
  IBrowserSessionConnection,
  IBrowserSessionData,
  IFindBrowserSessionsFilter,
} from '../domain';
import { BrowserMapper } from './browser.mapper';
import { BrowserlessClient } from './browserless.client';
import { BrowserWarmerService } from './browser-warmer.service';
import { IFileGateway } from '#/agent/file/domain';
import {
  browserStatePath,
  legacyBrowserStatePath,
} from '../domain/browserStatePath';
import { BrowserDisplay, IBrowserDisplayTaken } from '../domain/browserDisplay';
import {
  OWNER_CLIENT_ID,
  clientIdOfAccount,
} from '#/bridle/domain/chatIdentity';

@Injectable()
export class BrowserGateway extends IBrowserGateway {
  private readonly logger = new Logger(BrowserGateway.name);
  // One session holds the pool's display at a time (RANCH-79, A10). Every
  // door that starts a browser or hands out a link (console routes, the
  // runtime's routes, the tools) comes through this gateway, so the rule
  // is asked here and nowhere else.
  private readonly display = new BrowserDisplay();

  constructor(
    private readonly prisma: PrismaService,
    private readonly mapper: BrowserMapper,
    private readonly pool: BrowserlessClient,
    private readonly warmer: BrowserWarmerService,
    private readonly files: IFileGateway,
  ) {
    super();
  }

  async openSession(
    userId: string,
    accountKey: string,
    loginUrl?: string,
  ): Promise<IBrowserSessionConnection> {
    // Canonicalise so `Instagram` and `instagram` collapse onto one
    // session row + one S3 state file. Without this the upsert below
    // and the pool's profilePath diverge per case variant — that's how
    // `admin-instagram.json` and `admin-Instagram.json` ended up living
    // side by side in S3.
    accountKey = BrowserGateway.canonicalAccountKey(accountKey);
    // The display first, before a row is written or a browser started:
    // while another person's session holds it this throws, and nothing of
    // theirs is put on a display somebody else is looking at.
    const holder = await this.holderOf(userId);
    let taken: IBrowserDisplayTaken;
    try {
      taken = this.display.take(holder, accountKey, Date.now());
    } catch (refusal) {
      const existing = await this.existingWhileNotOnDisplay(
        refusal,
        userId,
        accountKey,
      );
      if (existing) return existing;
      throw refusal;
    }
    try {
      return await this.openOnDisplay(taken, userId, accountKey, loginUrl);
    } catch (err) {
      // No link went out, so nothing holds the display for this session.
      taken.giveBack();
      throw err;
    }
  }

  /**
   * The display is not this person's to take, and the session is already
   * there: the answer is the session as it is, with no link and no control
   * address. Nothing is taken, started or written.
   *
   * Why not the refusal: a runtime says "the person is done signing in" by
   * opening the session again and then asking for its cookies
   * (`harvestStorageState`), which needs no display. Refusing the open
   * lost a sign-in that was finished. The control address is left out
   * because connecting to it starts this person's browser on the display
   * somebody else is looking at. A person with no such session has nothing
   * to read, and waits.
   */
  private async existingWhileNotOnDisplay(
    refusal: unknown,
    userId: string,
    accountKey: string,
  ): Promise<IBrowserSessionConnection | null> {
    if (!(refusal instanceof ConflictException)) return null;
    const row = await this.prisma.browserSession.findUnique({
      where: { userId_accountKey: { userId, accountKey } },
    });
    if (!row) return null;
    return { session: this.mapper.toEntity(row), cdpUrl: '', vncUrl: null };
  }

  /**
   * Who holds the display, for a session stored under `userId`. The
   * Owner's sessions are under two ids: `admin` when a runtime opened
   * them from the chat, the account id when the console did. Both are one
   * holder, or the Owner would be told to wait for themselves. Everybody
   * else is their id. An account that cannot be read is its id too: the
   * stricter answer.
   */
  private async holderOf(userId: string): Promise<string> {
    if (userId === OWNER_CLIENT_ID) return userId;
    try {
      const account = await this.prisma.user.findUnique({
        where: { id: userId },
        select: { role: true },
      });
      return account
        ? clientIdOfAccount({ id: userId, role: account.role })
        : userId;
    } catch {
      return userId;
    }
  }

  private async openOnDisplay(
    taken: IBrowserDisplayTaken,
    userId: string,
    accountKey: string,
    loginUrl?: string,
  ): Promise<IBrowserSessionConnection> {
    // Upsert is intentional — repeated `openSession` for the same
    // (userId, accountKey) must reuse the same profile path. A new row
    // every call would orphan cookies on the PVC.
    const record = await this.prisma.browserSession.upsert({
      where: { userId_accountKey: { userId, accountKey } },
      create: this.mapper.toCreate({ userId, accountKey }),
      update: {
        lastUsedAt: new Date(),
        status: BrowserSessionStatusTypes.Active,
      },
    });

    const session = this.mapper.toEntity(record);
    this.onDisplay(taken, session.id);
    const cdpUrl = this.pool.buildCdpUrl(userId, accountKey, record.profileKey);

    // Warm via the API-local pool URL (matters in dev where api runs on
    // the host and the pool container's docker hostname isn't resolvable).
    // The CDP URL we return to callers still uses internalBase so the
    // runtime, which lives inside the cluster's docker network, can reach
    // it by service name.
    //
    // Fall back to a per-service known login URL if the caller didn't pass
    // one — agents often forget the parameter and we'd rather hand the
    // user a usable VNC view than a stack of about:blank tabs.
    const effectiveLoginUrl =
      loginUrl ?? BrowserGateway.defaultLoginUrl(accountKey);
    const warmed = await this.warmer.warm(
      session.id,
      this.pool.buildWarmCdpUrl(userId, accountKey, record.profileKey),
      effectiveLoginUrl,
    );
    if (!warmed.ok) {
      this.logger.warn(
        `Could not warm Chrome for ${session.id}: ${warmed.error} (vncUrl will render blank until the user navigates manually)`,
      );
    }

    return {
      session,
      cdpUrl,
      vncUrl: this.pool.buildVncUrl(userId, session.id, taken.hold.since),
    };
  }

  /**
   * The session the display now belongs to is known by its row. When the
   * display came from another session, that one's browser is let go: one
   * session is on the display, not the last two.
   */
  private onDisplay(taken: IBrowserDisplayTaken, sessionId: string): void {
    taken.hold.sessionId = sessionId;
    const earlier = taken.previous?.sessionId;
    if (earlier && earlier !== sessionId) this.warmer.release(earlier);
  }

  async closeSession(userId: string, sessionId: string): Promise<void> {
    const session = await this.requireOwned(userId, sessionId);
    this.warmer.release(session.id);
    await this.prisma.browserSession.update({
      where: { id: session.id },
      data: {
        status: BrowserSessionStatusTypes.Idle,
        lastUsedAt: new Date(),
      },
    });
  }

  async resetSession(
    userId: string,
    sessionId: string,
  ): Promise<IBrowserSessionConnection> {
    const session = await this.requireOwned(userId, sessionId);
    // Asked before the session is touched: a reset that has to wait leaves
    // the session as it was. openSession() below takes the display.
    this.display.refuseIfBusy(await this.holderOf(userId), Date.now());
    // Drop the warm hold so the current Chrome dies; openSession() below
    // re-warms on the same profile path. Flip status in between so the
    // admin UI shows "idle" instead of a stale "stuck" state.
    this.warmer.release(session.id);
    await this.prisma.browserSession.update({
      where: { id: session.id },
      data: {
        status: BrowserSessionStatusTypes.Idle,
        lastUsedAt: new Date(),
      },
    });
    return this.openSession(userId, session.accountKey);
  }

  async deleteSession(userId: string, sessionId: string): Promise<void> {
    const session = await this.requireOwned(userId, sessionId);
    this.warmer.release(session.id);
    const gone = await this.prisma.browserSession.delete({
      where: { id: session.id },
    });
    // Nothing removes the folder from the pool's volume: the API has no
    // hand there. What ends the login is that no later session opens that
    // folder again, because a new row has a profile key of its own
    // (RANCH-154). The log names what is left behind for whoever sweeps
    // the volume.
    this.logger.log(
      `Profile ${this.pool.profilePath(userId, session.accountKey, gone.profileKey)} is left on the pool volume and is not opened again`,
    );
  }

  async setStatus(
    userId: string,
    sessionId: string,
    status: BrowserSessionStatusTypes,
  ): Promise<IBrowserSessionData> {
    await this.requireOwned(userId, sessionId);
    const updated = await this.prisma.browserSession.update({
      where: { id: sessionId },
      data: { status, lastUsedAt: new Date() },
    });
    return this.mapper.toEntity(updated);
  }

  async findAll({
    userId,
    status,
  }: IFindBrowserSessionsFilter): Promise<IBrowserSessionData[]> {
    const rows = await this.prisma.browserSession.findMany({
      where: { userId, ...(status ? { status } : {}) },
      orderBy: { lastUsedAt: 'desc' },
    });
    return rows.map((r) => this.mapper.toEntity(r));
  }

  async findById(
    userId: string,
    sessionId: string,
  ): Promise<IBrowserSessionData | null> {
    const row = await this.prisma.browserSession.findFirst({
      where: { id: sessionId, userId },
    });
    return row ? this.mapper.toEntity(row) : null;
  }

  async mintVncUrl(userId: string, sessionId: string): Promise<string | null> {
    const session = await this.findById(userId, sessionId);
    // Whose session it is comes first: somebody else's id is answered as
    // before, whether or not the display is in use.
    if (!session) return null;
    // A link is the display, so asking for one takes it (or waits).
    const taken = this.display.take(
      await this.holderOf(userId),
      session.accountKey,
      Date.now(),
    );
    this.onDisplay(taken, session.id);
    return this.pool.buildVncUrl(userId, sessionId, taken.hold.since);
  }

  async harvestStorageState(userId: string, sessionId: string) {
    await this.requireOwned(userId, sessionId);
    const res = await this.warmer.harvestCookies(sessionId);
    if (!res.ok) {
      // The browser is gone and cannot be started while the display is
      // somebody else's: say when to come back, not what failed inside.
      this.display.refuseIfBusy(await this.holderOf(userId), Date.now());
      // 500 is the right semantic here — the session exists, the user is
      // authorised, but the pool didn't cough up the cookies. Caller can
      // retry after re-opening the session.
      throw new Error(`Harvest failed: ${res.error}`);
    }
    // localStorage harvest is intentionally skipped — see cookieHarvest.ts
    // in the runtime for the rationale (per-origin attach round-trips, and
    // login cookies cover what we need for auth).
    return { cookies: res.cookies, origins: [] };
  }

  async expireIdleSessions(idleMinutes: number): Promise<number> {
    const cutoff = new Date(Date.now() - idleMinutes * 60_000);
    const result = await this.prisma.browserSession.updateMany({
      where: {
        lastUsedAt: { lt: cutoff },
        status: {
          notIn: [
            BrowserSessionStatusTypes.Expired,
            BrowserSessionStatusTypes.NeedsLogin,
          ],
        },
      },
      data: { status: BrowserSessionStatusTypes.Expired },
    });
    if (result.count > 0) {
      this.logger.log(
        `Marked ${result.count} browser session(s) expired (idle > ${idleMinutes}m)`,
      );
    }
    return result.count;
  }

  async importStorageState(
    rancherUserId: string,
    agentId: string,
    userId: string,
    profile: string,
    cookies: unknown[],
    origins: unknown[] = [],
    userAgent?: string,
  ) {
    // The runtime reads the same path (browserStatePath, CLEAN-244): one
    // folder per chat identity. Keep the lowercase step and the whitelist of
    // canonicalAccountKey in sync with it — diverging means the file lands
    // where the agent never looks, or splits into case variants the way the
    // old admin-instagram.json / admin-Instagram.json files did.
    profile = BrowserGateway.canonicalAccountKey(profile);
    const path = browserStatePath(userId, profile);
    // Wrap format when userAgent is supplied so the runtime can replay
    // the SAME browser fingerprint that issued the cookies (Instagram
    // and friends invalidate sessions whose UA shifts between Mac Chrome
    // and Linux HeadlessChrome). Plain `{cookies, origins}` is preserved
    // for back-compat with state files that pre-dated this change.
    const payload = userAgent
      ? { userAgent, storageState: { cookies, origins } }
      : { cookies, origins };
    const body = JSON.stringify(payload, null, 2);
    await this.files.save(agentId, path, body);
    // Agents still on a runtime before 0.39 look only at the old flat name.
    const legacy = legacyBrowserStatePath(userId, profile);
    if (legacy) await this.files.save(agentId, legacy, body);
    // Mirror the import as a BrowserSession row so the admin UI shows
    // "you have cookies for X profile" in the same place pool sessions
    // appear. Same (userId, accountKey) upsert convention used by
    // openSession — repeated imports refresh lastUsedAt instead of
    // stacking rows.
    await this.prisma.browserSession.upsert({
      where: {
        userId_accountKey: { userId: rancherUserId, accountKey: profile },
      },
      create: this.mapper.toCreate({
        userId: rancherUserId,
        accountKey: profile,
      }),
      update: {
        lastUsedAt: new Date(),
        status: BrowserSessionStatusTypes.Idle,
      },
    });
    this.logger.log(
      `Imported ${cookies.length} cookies into ${agentId}:${path}${userAgent ? ' (with UA)' : ''}`,
    );
    return { path, cookies: cookies.length };
  }

  /**
   * Single source of truth for "what does this accountKey look like on
   * disk and in the DB". Lowercase + the same character whitelist as
   * the legacy regex, so two callers passing `Instagram` and
   * `instagram` end up upserting one BrowserSession row and writing one
   * S3 file. Mirrored in user/browserState.gateway.ts and the runtime's
   * browserLogin.repository — keep all three in sync.
   */
  static canonicalAccountKey(accountKey: string): string {
    return accountKey.toLowerCase().replace(/[^a-z0-9_:.-]/g, '_');
  }

  /**
   * Map an accountKey to the canonical login URL of the corresponding
   * service so the VNC view lands on something useful when the caller
   * forgot to pass loginUrl. The service token is read from the prefix
   * before the first `:` (case-insensitive) — so `instagram`,
   * `instagram:miybot`, and `INSTAGRAM:foo` all match.
   *
   * Add new mappings here when a new vertical (TikTok, Reddit, etc.)
   * shows up; don't sprinkle them across callers.
   */
  static defaultLoginUrl(accountKey: string): string {
    // Agents pass accountKey in a few shapes: "instagram", "instagram:miybot",
    // "instagram_miybot_v3", "instagram-test". Match by the service name
    // appearing as a token at the start of the slug — split on anything
    // that's not a lowercase letter, take the first non-empty chunk. Then
    // try a prefix match against our known list so "facebook_ads_main" and
    // "facebook:main" both land on facebook.
    const normalized = accountKey.toLowerCase();
    const head = normalized.split(/[^a-z]+/).filter(Boolean)[0] ?? '';

    // Order matters: longer / more specific matches win — facebook_ads
    // before facebook so "facebookads…" doesn't degrade to plain fb login.
    const matchers: Array<[RegExp, string]> = [
      [/^facebook_?ads/, 'https://www.facebook.com/login/'],
      [/^(facebook|meta)/, 'https://www.facebook.com/login/'],
      [/^instagram/, 'https://www.instagram.com/accounts/login/'],
      [/^(twitter|x)$/, 'https://x.com/login'],
      [/^twitter/, 'https://x.com/login'],
      [/^paypal/, 'https://www.paypal.com/signin'],
      [/^linkedin/, 'https://www.linkedin.com/login'],
      [/^(google|gmail|youtube)/, 'https://accounts.google.com/'],
      [/^stripe/, 'https://dashboard.stripe.com/login'],
      [/^github/, 'https://github.com/login'],
      [/^tiktok/, 'https://www.tiktok.com/login'],
    ];
    for (const [re, url] of matchers) {
      if (re.test(normalized) || re.test(head)) return url;
    }
    return 'about:blank';
  }

  // Returns the session if owned by userId; otherwise throws 404 (we don't
  // distinguish "not yours" from "not found" so we don't leak existence).
  private async requireOwned(
    userId: string,
    sessionId: string,
  ): Promise<IBrowserSessionData> {
    const session = await this.findById(userId, sessionId);
    if (!session) {
      throw new NotFoundException(`Browser session ${sessionId} not found`);
    }
    if (session.userId !== userId) {
      // Belt and suspenders — findById already filters by userId, but if
      // someone refactors that later this throws explicitly before any
      // browser-pool URL gets minted.
      throw new ForbiddenException();
    }
    return session;
  }
}
