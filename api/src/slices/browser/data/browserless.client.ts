import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { VIEW_LINK_TTL_MS } from '../domain/browserDisplay';

/**
 * Thin URL/token builder around the browserless v2 pool. We don't talk to
 * browserless's REST API for session lifecycle — instead we construct a
 * CDP-over-WebSocket URL that includes the per-session launch args
 * (notably --user-data-dir, which is what keeps tenants isolated). The
 * runtime calls `playwright.chromium.connectOverCDP(cdpUrl)` and the pool
 * spawns Chrome with those args on connect.
 */
@Injectable()
export class BrowserlessClient {
  constructor(
    private readonly config: ConfigService,
    private readonly jwt: JwtService,
  ) {}

  // Internal WS endpoint — runtime opens this via Playwright's
  // `chromium.connectOverCDP()`. We deliberately use `/chromium` (raw CDP
  // route, Puppeteer-backed launcher) rather than `/chromium/playwright`:
  // the latter routes through Playwright's launchServer which forbids
  // `--user-data-dir` in launch args, breaking persistent profiles.
  private get internalBase(): string {
    return this.config.get(
      'BROWSER_POOL_INTERNAL_URL',
      'ws://browser-pool.platform.svc.cluster.local:3000',
    );
  }

  private get internalCdpPath(): string {
    return this.config.get('BROWSER_POOL_CDP_PATH', '/chromium');
  }

  // Where THE API ITSELF reaches the pool to warm Chrome on openSession().
  // In prod this equals `internalBase` (same k8s Service hostname works from
  // every pod in the cluster). In local dev, the API runs on the host while
  // the pool runs in a docker container — the api can't resolve the
  // container's docker-network hostname, so we point it at the mapped
  // localhost port. Defaults to internalBase when unset.
  private get warmBase(): string {
    return this.config.get('BROWSER_POOL_WARM_URL', this.internalBase);
  }

  // Public host — only used for live VNC URLs humans open in a browser.
  private get publicBase(): string {
    return this.config.get(
      'BROWSER_POOL_PUBLIC_URL',
      'https://browser.ranch.cleanslice.org',
    );
  }

  // Template path appended to publicBase for the live view. Default matches
  // browserless v2 self-hosted `/live?id=...&token=...`. If you ever swap to
  // a different image (steel-browser, Browserbase, custom noVNC), override
  // `BROWSER_POOL_VNC_URL_TEMPLATE` instead of editing this file.
  // Placeholders: {sessionId}, {token}.
  private get vncUrlTemplate(): string {
    return this.config.get(
      'BROWSER_POOL_VNC_URL_TEMPLATE',
      '/live?id={sessionId}&token={token}',
    );
  }

  private get token(): string {
    const t = this.config.get<string>('BROWSER_POOL_TOKEN');
    if (!t) {
      throw new Error(
        'BROWSER_POOL_TOKEN missing — set it in ranch-secrets so the API can mint browser URLs.',
      );
    }
    return t;
  }

  /**
   * Build the raw CDP WS endpoint. Profile path embeds userId so two
   * tenants can never share Chrome storage — even if the pool is
   * compromised, an attacker would need to forge a userId match before
   * the path collides with another user's profile.
   *
   * Use `chromium.connectOverCDP(wsEndpoint)` in the runtime — the
   * `/chromium` route uses Puppeteer's launcher, which accepts
   * `--user-data-dir` cleanly (Playwright's launcher would reject it).
   */
  buildCdpUrl(
    userId: string,
    accountKey: string,
    profileKey?: string | null,
  ): string {
    return this.buildCdpUrlAt(
      this.internalBase,
      userId,
      accountKey,
      profileKey,
    );
  }

  /**
   * Same CDP URL the runtime gets, but anchored at `warmBase` — used by
   * BrowserWarmerService since the api process runs outside the docker
   * network in dev and needs the mapped host port.
   */
  buildWarmCdpUrl(
    userId: string,
    accountKey: string,
    profileKey?: string | null,
  ): string {
    return this.buildCdpUrlAt(this.warmBase, userId, accountKey, profileKey);
  }

  private buildCdpUrlAt(
    base: string,
    userId: string,
    accountKey: string,
    profileKey?: string | null,
  ): string {
    const profilePath = this.profilePath(userId, accountKey, profileKey);
    // No `stealth: true` here: browserless v2's stealth plugin patches the
    // page in a way that conflicts with its own internal page tracking and
    // crashes Chromium with "Requesting main frame too early!" on any
    // moderately heavy site (Twitter, Instagram). The interactive VNC
    // login flow doesn't need stealth — the user is signing in like any
    // other human. Apply stealth in the runtime where we drive Playwright
    // ourselves and can pin it to playwright-extra.
    //
    // We DO override the User-Agent: browserless ships Chrome For Testing,
    // whose default UA includes "HeadlessChrome/<ver>" even with
    // `headless: false`. Twitter/X and Meta fingerprint this and trap the
    // login form into an infinite reload. Rewriting it to "Chrome/<ver>"
    // lets a human sign in normally — anti-bot heuristics that hinge on
    // the UA string then see a plain stable Chrome.
    const launch = {
      args: [
        `--user-data-dir=${profilePath}`,
        '--disable-blink-features=AutomationControlled',
        '--no-sandbox',
        '--user-agent=Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
      ],
      headless: false,
    };
    const query = new URLSearchParams({
      token: this.token,
      launch: JSON.stringify(launch),
    });
    return `${base}${this.internalCdpPath}?${query.toString()}`;
  }

  /**
   * Sign a short-lived JWT scoped to one session and return a URL the user
   * can open in a browser to drive the running Chrome over VNC. Used for
   * 2FA / CAPTCHA flows where the agent can't proceed without a human.
   *
   * The path comes from BROWSER_POOL_VNC_URL_TEMPLATE so a deploy can
   * swap the image (browserless, steel-browser, etc.) without code changes.
   */
  buildVncUrl(userId: string, sessionId: string, ord: number): string {
    // `typ` names the job (RANCH-8): a browser view, no sign-in. The proxy
    // checks `scope`, `sid` and `ord`; every chat path refuses it.
    //
    // `ord` is when this session took the pool's display, in ms (RANCH-79,
    // A10): the proxy honours the session with the latest one and turns
    // away a link of a session that held the display before it. The link's
    // life is the hold's: the gateway keeps the display for the session
    // until this token expires.
    const token = this.jwt.sign(
      { sub: userId, sid: sessionId, scope: 'browser:vnc', typ: 'vnc', ord },
      { expiresIn: VIEW_LINK_TTL_MS / 1000 },
    );
    const path = this.vncUrlTemplate
      .replace('{sessionId}', encodeURIComponent(sessionId))
      .replace('{token}', encodeURIComponent(token));
    return `${this.publicBase}${path.startsWith('/') ? path : '/' + path}`;
  }

  /**
   * Single source of truth for where a tenant's profile lives. Centralized
   * here so no controller, mapper, or runtime can construct it from raw
   * user input — userId always comes from JWT context one frame up.
   */
  profilePath(
    userId: string,
    accountKey: string,
    profileKey?: string | null,
  ): string {
    const safeAccount = BrowserlessClient.slug(accountKey);
    if (!userId || !safeAccount) {
      throw new Error('Refusing to build profile path with empty segments');
    }
    // A session row carries a key of its own (RANCH-154): a session that
    // was deleted and made again gets a new folder, so the login of the
    // deleted one is never opened again. A row from before the key has
    // none and keeps the folder it always had. The dot cannot come from an
    // account key, whose slug has no dot.
    const key = (profileKey ?? '').replace(/[^a-z0-9]/g, '');
    return `/profiles/${userId}/${safeAccount}${key ? `.${key}` : ''}`;
  }

  // Conservative slug — accountKey is user-provided ("instagram:miybot"),
  // so anything outside [a-z0-9_:-] gets stripped before it ever touches
  // a filesystem path. Pure transform, declared static so eslint's
  // unbound-method rule doesn't flag the call site.
  private static slug(input: string): string {
    return input
      .toLowerCase()
      .replace(/[^a-z0-9_:-]/g, '-')
      .replace(/^-+|-+$/g, '');
  }
}
