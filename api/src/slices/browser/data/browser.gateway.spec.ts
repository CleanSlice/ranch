import { ConflictException, NotFoundException } from '@nestjs/common';
import { BrowserGateway } from './browser.gateway';
import { BrowserMapper } from './browser.mapper';
import { BrowserlessClient } from './browserless.client';
import { BrowserWarmerService } from './browser-warmer.service';
import { BrowserSessionStatusTypes } from '../domain';
import {
  BROWSER_DISPLAY_BUSY,
  BROWSER_DISPLAY_TURN_ENDED,
  LONGEST_HOLD_MS,
  VIEW_LINK_TTL_MS,
} from '../domain/browserDisplay';

// Minimal in-memory stub for the parts of PrismaService the gateway uses.
// Keeps tests free of a real DB while still exercising the gateway's own
// logic (authz, status transitions, expiry rules).
function makePrismaStub() {
  const rows: Record<
    string,
    ReturnType<BrowserMapper['toCreate']> & {
      createdAt: Date;
      updatedAt: Date;
    }
  > = {};

  return {
    rows,
    // Accounts the gateway asks the role of: only the Owner matters to it.
    user: {
      findUnique: jest.fn(({ where }: { where: { id: string } }) =>
        Promise.resolve(
          where.id === 'owner-account-id' ? { role: 'Owner' } : null,
        ),
      ),
    },
    browserSession: {
      findUnique: jest.fn(
        ({
          where,
        }: {
          where: { userId_accountKey: { userId: string; accountKey: string } };
        }) =>
          Promise.resolve(
            Object.values(rows).find(
              (r) =>
                r.userId === where.userId_accountKey.userId &&
                r.accountKey === where.userId_accountKey.accountKey,
            ) ?? null,
          ),
      ),
      upsert: jest.fn(async ({ where, create, update }) => {
        const existing = Object.values(rows).find(
          (r) =>
            r.userId === where.userId_accountKey.userId &&
            r.accountKey === where.userId_accountKey.accountKey,
        );
        const now = new Date();
        if (existing) {
          Object.assign(existing, update, { updatedAt: now });
          return existing;
        }
        const row = { ...create, createdAt: now, updatedAt: now };
        rows[create.id] = row as (typeof rows)[string];
        return row;
      }),
      findFirst: jest.fn(
        async ({ where }: { where: { id: string; userId: string } }) => {
          const row = rows[where.id];
          if (!row) return null;
          return row.userId === where.userId ? row : null;
        },
      ),
      findMany: jest.fn(
        async ({ where }: { where: { userId: string; status?: string } }) => {
          return Object.values(rows)
            .filter(
              (r) =>
                r.userId === where.userId &&
                // Enum and string compare by value via String() — eslint's
                // no-unsafe-enum-comparison flags raw `===` between branded
                // enum and plain string.
                (where.status === undefined ||
                  String(r.status) === String(where.status)),
            )
            .sort((a, b) => b.lastUsedAt.getTime() - a.lastUsedAt.getTime());
        },
      ),
      update: jest.fn(
        async ({
          where,
          data,
        }: {
          where: { id: string };
          data: Record<string, unknown>;
        }) => {
          const row = rows[where.id];
          if (!row) throw new Error('record not found');
          Object.assign(row, data, { updatedAt: new Date() });
          return row;
        },
      ),
      delete: jest.fn(async ({ where }: { where: { id: string } }) => {
        const row = rows[where.id];
        delete rows[where.id];
        return row;
      }),
      updateMany: jest.fn(async ({ where, data }) => {
        let count = 0;
        for (const row of Object.values(rows)) {
          if (where.lastUsedAt?.lt && row.lastUsedAt >= where.lastUsedAt.lt)
            continue;
          if (where.status?.notIn?.includes(row.status)) continue;
          Object.assign(row, data, { updatedAt: new Date() });
          count++;
        }
        return { count };
      }),
    },
  };
}

function makePool(): BrowserlessClient {
  return {
    buildCdpUrl: jest.fn(
      (u: string, a: string) => `ws://pool/chromium?u=${u}&a=${a}`,
    ),
    // Same URL pattern as the runtime-facing one in tests — the
    // host-vs-cluster distinction the production code makes doesn't
    // matter for the gateway's logic.
    buildWarmCdpUrl: jest.fn(
      (u: string, a: string) => `ws://pool-warm/chromium?u=${u}&a=${a}`,
    ),
    buildVncUrl: jest.fn(
      (u: string, s: string, ord: number) =>
        `https://browser.example/live?id=${s}&u=${u}&ord=${ord}`,
    ),
    profilePath: jest.fn((u: string, a: string) => `/profiles/${u}/${a}`),
  } as unknown as BrowserlessClient;
}

// Warmer normally opens a CDP WebSocket; in tests we just track that it was
// asked to warm/release so we can assert lifecycle integration without
// pulling in `ws` or pretending to be browserless.
function makeWarmer(): BrowserWarmerService & {
  warm: jest.Mock;
  release: jest.Mock;
  harvestCookies: jest.Mock;
} {
  return {
    warm: jest.fn(async () => ({ ok: true })),
    release: jest.fn(),
    harvestCookies: jest.fn(async () => ({
      ok: false,
      error: 'No warm hold',
    })),
    onModuleDestroy: jest.fn(),
  } as unknown as BrowserWarmerService & {
    warm: jest.Mock;
    release: jest.Mock;
    harvestCookies: jest.Mock;
  };
}

// FileGateway here is just a `.save()` spy — the gateway tests assert
// what we ask it to write, not the actual S3 round-trip (covered by the
// existing FileGateway tests in agent/file).
type IFileGatewayMock = { save: jest.Mock };
function makeFiles(): IFileGatewayMock {
  return { save: jest.fn(async () => undefined) };
}

describe('BrowserGateway', () => {
  let prisma: ReturnType<typeof makePrismaStub>;
  let pool: BrowserlessClient;
  let warmer: ReturnType<typeof makeWarmer>;
  let files: IFileGatewayMock;
  let gateway: BrowserGateway;

  /** Let this much time pass: a view link, and the display with it, lasts VIEW_LINK_TTL_MS. */
  const later = (ms: number) => jest.setSystemTime(Date.now() + ms);
  const linkExpires = () => later(VIEW_LINK_TTL_MS + 1);

  afterEach(() => {
    jest.useRealTimers();
  });

  beforeEach(() => {
    jest.useFakeTimers({ now: new Date('2026-12-20T10:00:00.000Z') });
    prisma = makePrismaStub();
    pool = makePool();
    warmer = makeWarmer();
    files = makeFiles();
    gateway = new BrowserGateway(
      // The PrismaService dep is typed as the full client; the gateway only
      // touches `browserSession`, so a structural stub is enough.
      prisma as unknown as ConstructorParameters<typeof BrowserGateway>[0],
      new BrowserMapper(),
      pool,
      warmer,
      files as unknown as ConstructorParameters<typeof BrowserGateway>[4],
    );
  });

  describe('openSession', () => {
    it('creates a row on first call and returns CDP + VNC URLs', async () => {
      const conn = await gateway.openSession('alice', 'instagram');

      expect(conn.session.userId).toBe('alice');
      expect(conn.session.accountKey).toBe('instagram');
      expect(conn.session.status).toBe(BrowserSessionStatusTypes.Idle);
      expect(conn.cdpUrl).toContain('alice');
      expect(conn.cdpUrl).toContain('instagram');
      expect(conn.vncUrl).toContain(conn.session.id);
    });

    it('reuses the same row when called twice for the same (userId, accountKey)', async () => {
      const first = await gateway.openSession('alice', 'instagram');
      const second = await gateway.openSession('alice', 'instagram');

      // Same row id → same profile path → cookies aren't orphaned.
      expect(second.session.id).toBe(first.session.id);
      // Status flips to Active on reuse (we know the runtime is connecting).
      expect(second.session.status).toBe(BrowserSessionStatusTypes.Active);
    });

    it('keeps separate rows per (userId, accountKey)', async () => {
      // One person at a time holds the display (see the display cases
      // below): bob opens once alice's link has run out, and so on.
      const a = await gateway.openSession('alice', 'instagram');
      linkExpires();
      const b = await gateway.openSession('bob', 'instagram');
      linkExpires();
      const c = await gateway.openSession('alice', 'paypal');
      expect(new Set([a.session.id, b.session.id, c.session.id]).size).toBe(3);
    });

    it('warms Chrome with a service-specific login URL when caller omits it', async () => {
      await gateway.openSession('alice', 'instagram:miybot');
      // 3rd warmer arg is the URL we navigate Chrome to. Verifies the
      // accountKey → loginUrl mapping kicks in for the common case where
      // the agent forgot to pass loginUrl.
      expect(warmer.warm).toHaveBeenCalledWith(
        expect.any(String),
        expect.any(String),
        'https://www.instagram.com/accounts/login/',
      );
    });

    it.each([
      ['instagram', 'https://www.instagram.com/accounts/login/'],
      ['instagram_miybot_v3', 'https://www.instagram.com/accounts/login/'],
      ['Instagram-test', 'https://www.instagram.com/accounts/login/'],
      ['twitter', 'https://x.com/login'],
      ['x', 'https://x.com/login'],
      ['twitter_main', 'https://x.com/login'],
      ['facebook_ads_q2', 'https://www.facebook.com/login/'],
      ['facebook:personal', 'https://www.facebook.com/login/'],
      ['paypal_business', 'https://www.paypal.com/signin'],
    ])('routes %s → %s regardless of delimiter', async (key, expected) => {
      await gateway.openSession('alice', key);
      expect(warmer.warm).toHaveBeenCalledWith(
        expect.any(String),
        expect.any(String),
        expected,
      );
    });

    it('warms with caller-provided loginUrl when present', async () => {
      await gateway.openSession(
        'alice',
        'paypal',
        'https://www.paypal.com/some/deep/link',
      );
      expect(warmer.warm).toHaveBeenCalledWith(
        expect.any(String),
        expect.any(String),
        'https://www.paypal.com/some/deep/link',
      );
    });

    it('falls back to about:blank for an unknown service prefix', async () => {
      await gateway.openSession('alice', 'novel:thing');
      expect(warmer.warm).toHaveBeenCalledWith(
        expect.any(String),
        expect.any(String),
        'about:blank',
      );
    });
  });

  describe('importStorageState', () => {
    const cookies = [
      {
        name: 'sessionid',
        value: 'xyz',
        domain: '.instagram.com',
        path: '/',
        expires: -1,
        httpOnly: true,
        secure: true,
        sameSite: 'Lax' as const,
      },
    ];

    it('writes a Playwright-shaped storageState file under the agent prefix', async () => {
      const res = await gateway.importStorageState(
        'rancher-user-1',
        'agent-abc',
        'admin',
        'instagram',
        cookies,
      );
      // Single-source-of-truth for the path shape: runtime\'s localStatePath
      // must compose the same value or the file lands somewhere browser_play
      // doesn\'t look.
      expect(res).toEqual({
        path: 'browser-state/admin/instagram.json',
        cookies: 1,
      });
      // The folder (CLEAN-244), and the old flat name for runtimes before
      // 0.39 — the same content in both.
      expect(files.save).toHaveBeenCalledTimes(2);
      const [agentId, path, content] = files.save.mock.calls[0];
      expect(agentId).toBe('agent-abc');
      expect(path).toBe('browser-state/admin/instagram.json');
      expect(files.save.mock.calls[1][1]).toBe(
        'browser-state/admin-instagram.json',
      );
      expect(files.save.mock.calls[1][2]).toBe(content);
      const parsed = JSON.parse(content as string) as {
        cookies: unknown[];
        origins: unknown[];
      };
      expect(parsed.cookies).toHaveLength(1);
      expect(parsed.origins).toEqual([]);
    });

    it('sanitises userId and profile to filename-safe segments', async () => {
      await gateway.importStorageState(
        'rancher-user-1',
        'agent-abc',
        '55212224/../../etc',
        'paypal:business main',
        cookies,
      );
      const [, path] = files.save.mock.calls[0];
      // The identity is encoded (no slash, no dot), the profile sanitized:
      // the runtime's browserStatePath does the same, so they line up. No
      // old flat name for such an id.
      expect(path).toBe(
        'browser-state/55212224~2f~2e~2e~2f~2e~2e~2fetc/paypal:business_main.json',
      );
      expect(path).not.toContain('/etc');
      expect(files.save).toHaveBeenCalledTimes(1);
    });

    it('case-folds profile so Instagram and instagram share one file', async () => {
      // Regression for legacy state where `admin-instagram.json` and
      // `admin-Instagram.json` both existed: any caller mismatching the
      // case stored cookies the next caller would never read. The
      // runtime\'s localStatePath applies the same .toLowerCase() before
      // the sanitization regex.
      await gateway.importStorageState(
        'rancher-user-1',
        'agent-abc',
        'admin',
        'Instagram',
        cookies,
      );
      const [, path] = files.save.mock.calls[0];
      expect(path).toBe('browser-state/admin/instagram.json');
    });
  });

  describe('authz (requireOwned via mutating methods)', () => {
    it("throws 404 when one user tries to act on another user's session", async () => {
      const conn = await gateway.openSession('alice', 'instagram');

      // 404 (not 403) — we deliberately conflate "doesn't exist" with "not
      // yours" so an attacker can't probe for the existence of other users'
      // session IDs.
      await expect(
        gateway.closeSession('eve', conn.session.id),
      ).rejects.toBeInstanceOf(NotFoundException);
      await expect(
        gateway.setStatus(
          'eve',
          conn.session.id,
          BrowserSessionStatusTypes.NeedsLogin,
        ),
      ).rejects.toBeInstanceOf(NotFoundException);
      await expect(
        gateway.deleteSession('eve', conn.session.id),
      ).rejects.toBeInstanceOf(NotFoundException);
      await expect(
        gateway.resetSession('eve', conn.session.id),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('throws 404 for a session id that does not exist', async () => {
      await expect(
        gateway.closeSession('alice', 'browser-does-not-exist'),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('mintVncUrl returns null (not throws) for cross-user — used by polling UIs', async () => {
      const conn = await gateway.openSession('alice', 'instagram');
      const eveUrl = await gateway.mintVncUrl('eve', conn.session.id);
      expect(eveUrl).toBeNull();
    });
  });

  describe('a deleted session is not found again (RANCH-154)', () => {
    it('opens the same folder while the session lives, and a new one after it was deleted', async () => {
      const keyOf = (): unknown =>
        (pool.buildCdpUrl as jest.Mock).mock.calls.at(-1)?.[2];
      const first = await gateway.openSession('alice', 'instagram');
      const before = keyOf();
      expect(before).toMatch(/^[a-z0-9]{16}$/);
      expect((pool.buildWarmCdpUrl as jest.Mock).mock.calls.at(-1)?.[2]).toBe(
        before,
      );

      await gateway.openSession('alice', 'instagram');
      expect(keyOf()).toBe(before);

      await gateway.deleteSession('alice', first.session.id);
      await gateway.openSession('alice', 'instagram');
      expect(keyOf()).toMatch(/^[a-z0-9]{16}$/);
      expect(keyOf()).not.toBe(before);
    });
  });

  describe('findAll', () => {
    it('only returns sessions owned by the caller', async () => {
      await gateway.openSession('alice', 'instagram');
      await gateway.openSession('alice', 'paypal');
      linkExpires();
      await gateway.openSession('bob', 'instagram');

      const aliceRows = await gateway.findAll({ userId: 'alice' });
      expect(aliceRows.map((r) => r.accountKey).sort()).toEqual([
        'instagram',
        'paypal',
      ]);
    });

    it('filters by status when provided', async () => {
      await gateway.openSession('alice', 'instagram');
      const conn = await gateway.openSession('alice', 'paypal');
      await gateway.setStatus(
        'alice',
        conn.session.id,
        BrowserSessionStatusTypes.NeedsLogin,
      );

      const onlyNeedsLogin = await gateway.findAll({
        userId: 'alice',
        status: BrowserSessionStatusTypes.NeedsLogin,
      });
      expect(onlyNeedsLogin).toHaveLength(1);
      expect(onlyNeedsLogin[0].accountKey).toBe('paypal');
    });
  });

  /**
   * RANCH-79, A10 (interim). The pool draws every browser on one display,
   * and a view link opens that display, keyboard included. So one person's
   * session holds it at a time: while a link of theirs can still be opened,
   * nobody else's browser is started on it and nobody else gets a link.
   */
  describe('the display: one session at a time', () => {
    const busy = async (call: Promise<unknown>) => {
      const error = await call.then(
        () => null,
        (e: unknown) => e,
      );
      expect(error).toBeInstanceOf(ConflictException);
      return (error as ConflictException).getResponse() as {
        code: string;
        message: string;
        retryAt: string;
      };
    };
    const ordOf = (vncUrl: string | null) =>
      Number(new URL(String(vncUrl)).searchParams.get('ord'));

    it('makes a second person wait, and starts nothing for them', async () => {
      await gateway.openSession('alice', 'instagram');
      warmer.warm.mockClear();

      const refusal = await busy(gateway.openSession('bob', 'instagram'));

      expect(refusal.code).toBe(BROWSER_DISPLAY_BUSY);
      // When to come back, in words and as a time a caller can read.
      expect(refusal.message).toContain('10:15 UTC');
      expect(refusal.retryAt).toBe('2026-12-20T10:15:00.000Z');
      // It says somebody holds it, never who or which account.
      expect(refusal.message).not.toContain('alice');
      expect(refusal.message).not.toContain('instagram');
      expect(warmer.warm).not.toHaveBeenCalled();
      expect(Object.values(prisma.rows).map((r) => r.userId)).toEqual([
        'alice',
      ]);
    });

    it('gives the second person no link to look at the first one’s browser', async () => {
      const bobs = await gateway.openSession('bob', 'paypal');
      linkExpires();
      await gateway.openSession('alice', 'instagram');
      const minted = (pool.buildVncUrl as jest.Mock).mock.calls.length;

      const refusal = await busy(gateway.mintVncUrl('bob', bobs.session.id));

      expect(refusal.code).toBe(BROWSER_DISPLAY_BUSY);
      expect((pool.buildVncUrl as jest.Mock).mock.calls).toHaveLength(minted);
    });

    it('refuses a reset before it touches the session', async () => {
      const bobs = await gateway.openSession('bob', 'paypal');
      linkExpires();
      await gateway.openSession('alice', 'instagram');
      warmer.release.mockClear();
      const before = { ...prisma.rows[bobs.session.id] };

      await busy(gateway.resetSession('bob', bobs.session.id));

      expect(warmer.release).not.toHaveBeenCalled();
      expect(prisma.rows[bobs.session.id]).toEqual(before);
    });

    it('still answers null, not “busy”, for a session that is not the caller’s', async () => {
      const alices = await gateway.openSession('alice', 'instagram');

      expect(await gateway.mintVncUrl('eve', alices.session.id)).toBeNull();
    });

    it('frees the display when the holder’s last link has run out', async () => {
      await gateway.openSession('alice', 'instagram');

      later(VIEW_LINK_TTL_MS - 1);
      await busy(gateway.openSession('bob', 'instagram'));
      later(2);
      const bobs = await gateway.openSession('bob', 'instagram');

      expect(bobs.session.userId).toBe('bob');
    });

    it('holds for as long as a link of the holder can still be opened', async () => {
      const alices = await gateway.openSession('alice', 'instagram');
      later(10 * 60_000);
      await gateway.mintVncUrl('alice', alices.session.id);

      // The first link has run out; the one minted at 10:10 has not.
      later(6 * 60_000);
      const refusal = await busy(gateway.openSession('bob', 'instagram'));
      expect(refusal.retryAt).toBe('2026-12-20T10:25:00.000Z');

      later(9 * 60_000 + 1);
      await gateway.openSession('bob', 'instagram');
    });

    it('does not pass the display on when the holder closes or deletes the session: the link is still out', async () => {
      const alices = await gateway.openSession('alice', 'instagram');
      await gateway.closeSession('alice', alices.session.id);
      await busy(gateway.openSession('bob', 'instagram'));

      await gateway.deleteSession('alice', alices.session.id);
      await busy(gateway.openSession('bob', 'instagram'));

      linkExpires();
      await gateway.openSession('bob', 'instagram');
    });

    it('lets the same person move to another of their sessions, and lets the earlier browser go', async () => {
      const first = await gateway.openSession('alice', 'instagram');
      warmer.release.mockClear();
      later(60_000);

      const second = await gateway.openSession('alice', 'paypal');

      expect(warmer.release).toHaveBeenCalledWith(first.session.id);
      // The proxy tells the sessions apart by when each took the display.
      expect(ordOf(second.vncUrl)).toBeGreaterThan(ordOf(first.vncUrl));
      // And back, by asking for a link: the display is the first one's again.
      later(60_000);
      const again = await gateway.mintVncUrl('alice', first.session.id);
      expect(ordOf(again)).toBeGreaterThan(ordOf(second.vncUrl));
    });

    it('marks every link of one hold with the moment the session took the display', async () => {
      const opened = await gateway.openSession('alice', 'instagram');
      later(60_000);
      const minted = await gateway.mintVncUrl('alice', opened.session.id);
      later(60_000);
      const reopened = await gateway.openSession('alice', 'instagram');
      later(60_000);
      const reset = await gateway.resetSession('alice', opened.session.id);

      const taken = new Date('2026-12-20T10:00:00.000Z').getTime();
      expect(
        [opened.vncUrl, minted, reopened.vncUrl, reset.vncUrl].map(ordOf),
      ).toEqual([taken, taken, taken, taken]);
    });

    it('gives the next holder a later mark, even within the same millisecond', async () => {
      const first = await gateway.openSession('alice', 'instagram');
      const second = await gateway.openSession('alice', 'paypal');

      expect(ordOf(second.vncUrl)).toBeGreaterThan(ordOf(first.vncUrl));
    });

    /**
     * A hold is renewed by every new link, so without a limit one person
     * keeps the display for as long as they keep asking. The limit counts
     * from when the person took the display and bites only when somebody
     * else has asked for it meanwhile.
     */
    describe('the longest hold', () => {
      const MIN = 60_000;

      it('is 45 minutes: three links', () => {
        expect(LONGEST_HOLD_MS).toBe(3 * VIEW_LINK_TTL_MS);
      });

      it('does not stop a holder nobody is waiting behind', async () => {
        const alices = await gateway.openSession('alice', 'instagram');
        for (let i = 0; i < 9; i += 1) {
          later(10 * MIN);
          await gateway.mintVncUrl('alice', alices.session.id);
        }
        expect(await gateway.mintVncUrl('alice', alices.session.id)).toContain(
          alices.session.id,
        );
      });

      it('refuses a renewal after it when somebody waits, and the display passes to them', async () => {
        const alices = await gateway.openSession('alice', 'instagram');
        later(5 * MIN);
        const waiting = await busy(gateway.openSession('bob', 'instagram'));
        // The one who waits is told the latest it can take: 45 minutes
        // and the last link, from 10:00.
        expect(waiting.message).toContain('11:00 UTC');

        // 10:10 … 10:40: still inside the 45 minutes, links are given.
        later(5 * MIN);
        for (let i = 0; i < 4; i += 1) {
          await gateway.mintVncUrl('alice', alices.session.id);
          later(10 * MIN);
        }
        // 10:50. The last link, of 10:40, runs to 10:55.
        const ended = await busy(
          gateway.mintVncUrl('alice', alices.session.id),
        );
        expect(ended.code).toBe(BROWSER_DISPLAY_TURN_ENDED);
        expect(ended.message).toContain('10:55 UTC');
        await busy(gateway.resetSession('alice', alices.session.id));

        // 10:55 and a moment: the display is free, and it is bob's turn,
        // not alice's again.
        later(5 * MIN + 1);
        expect(
          (await busy(gateway.mintVncUrl('alice', alices.session.id))).code,
        ).toBe(BROWSER_DISPLAY_TURN_ENDED);
        const bobs = await gateway.openSession('bob', 'instagram');
        expect(bobs.session.userId).toBe('bob');
        expect(
          (await busy(gateway.mintVncUrl('alice', alices.session.id))).code,
        ).toBe(BROWSER_DISPLAY_BUSY);
      });

      it('counts from when the person took the display, not from their latest session', async () => {
        await gateway.openSession('alice', 'instagram');
        later(5 * MIN);
        await busy(gateway.openSession('bob', 'instagram'));
        later(5 * MIN);
        // 10:10: another session of alice's takes the display over.
        const second = await gateway.openSession('alice', 'paypal');
        for (let i = 0; i < 3; i += 1) {
          later(10 * MIN);
          await gateway.mintVncUrl('alice', second.session.id);
        }
        later(5 * MIN); // 10:45, 45 minutes after instagram was opened

        const ended = await busy(
          gateway.mintVncUrl('alice', second.session.id),
        );
        expect(ended.code).toBe(BROWSER_DISPLAY_TURN_ENDED);
      });

      it('lets the one whose turn ended back in when nobody took the display for a link’s time', async () => {
        const alices = await gateway.openSession('alice', 'instagram');
        await busy(gateway.openSession('bob', 'instagram'));
        for (let i = 0; i < 4; i += 1) {
          later(10 * MIN);
          await gateway.mintVncUrl('alice', alices.session.id);
        }
        later(10 * MIN); // 10:50; the last link, of 10:40, runs to 10:55
        const ended = await busy(
          gateway.mintVncUrl('alice', alices.session.id),
        );
        expect(ended.retryAt).toBe('2026-12-20T11:10:00.000Z');
        expect(ended.message).toContain('11:10 UTC');

        later(10 * MIN); // 11:00: free since 10:55, bob never came
        await busy(gateway.mintVncUrl('alice', alices.session.id));
        later(10 * MIN + 1); // a link's time after 10:55
        await gateway.openSession('alice', 'instagram');
      });
    });

    /**
     * A runtime says "the person is done" by opening the session again and
     * then asking for its cookies. The cookies need no display. So an open
     * for a session that already exists is not answered "wait" when the
     * display is somebody else's: it is answered with the session and no
     * link, takes nothing and starts nothing, and the harvest goes on.
     */
    describe('a session that already exists, while the display is not its person’s', () => {
      it('is answered with the session and no link, and takes nothing', async () => {
        const alices = await gateway.openSession('alice', 'instagram');
        linkExpires();
        await gateway.openSession('bob', 'paypal'); // 10:15, to 10:30
        later(60_000);
        warmer.warm.mockClear();
        warmer.release.mockClear();
        const minted = (pool.buildVncUrl as jest.Mock).mock.calls.length;
        const before = { ...prisma.rows[alices.session.id] };

        const answer = await gateway.openSession('alice', 'instagram');

        expect(answer.session.id).toBe(alices.session.id);
        expect(answer.vncUrl).toBeNull();
        // No control address either: connecting to it would start alice's
        // browser on the display bob is looking at.
        expect(answer.cdpUrl).toBe('');
        expect(warmer.warm).not.toHaveBeenCalled();
        expect(warmer.release).not.toHaveBeenCalled();
        expect((pool.buildVncUrl as jest.Mock).mock.calls).toHaveLength(minted);
        expect(prisma.rows[alices.session.id]).toEqual(before);
        // Bob's hold is neither taken nor made longer.
        const told = await busy(gateway.openSession('carol', 'instagram'));
        expect(told.retryAt).toBe('2026-12-20T10:30:00.001Z');
      });

      it('still makes a person with no such session wait', async () => {
        await gateway.openSession('alice', 'instagram');
        linkExpires();
        await gateway.openSession('bob', 'paypal');

        const told = await busy(gateway.openSession('alice', 'github'));
        expect(told.code).toBe(BROWSER_DISPLAY_BUSY);
      });

      it('lets the cookies of a browser that is still open be read after the person’s turn ended', async () => {
        const alices = await gateway.openSession('alice', 'instagram');
        await busy(gateway.openSession('bob', 'paypal'));
        for (let i = 0; i < 4; i += 1) {
          later(10 * 60_000);
          await gateway.mintVncUrl('alice', alices.session.id);
        }
        later(10 * 60_000); // 10:50: the turn has ended, the browser is still open
        warmer.warm.mockClear();
        warmer.harvestCookies.mockResolvedValue({ ok: true, cookies: [] });

        const answer = await gateway.openSession('alice', 'instagram');
        const state = await gateway.harvestStorageState(
          'alice',
          answer.session.id,
        );

        expect(answer.vncUrl).toBeNull();
        // Not started again: that would close the browser being read.
        expect(warmer.warm).not.toHaveBeenCalled();
        expect(state).toEqual({ cookies: [], origins: [] });
      });

      it('says when to come back, not “no warm hold”, when the browser is gone and the display is somebody else’s', async () => {
        const alices = await gateway.openSession('alice', 'instagram');
        linkExpires();
        await gateway.openSession('bob', 'paypal');

        const told = await busy(
          gateway.harvestStorageState('alice', alices.session.id),
        );

        expect(told.code).toBe(BROWSER_DISPLAY_BUSY);
        expect(told.message).toContain('10:30 UTC');
      });
    });

    /**
     * The Owner's sessions are stored under two ids: `admin` when a
     * runtime opens them from the chat, the account id when the console
     * does. They are one person, and one holder of the display.
     */
    describe('the Owner, under either id', () => {
      it('is not told to wait for themselves', async () => {
        const fromChat = await gateway.openSession('admin', 'instagram');
        later(60_000);

        const fromConsole = await gateway.openSession(
          'owner-account-id',
          'paypal',
        );
        const link = await gateway.mintVncUrl('admin', fromChat.session.id);

        expect(fromConsole.vncUrl).toContain(fromConsole.session.id);
        expect(link).toContain(fromChat.session.id);
        // The rows stay under the id each door used.
        expect(fromConsole.session.userId).toBe('owner-account-id');
      });

      it('holds it against anybody else under either id', async () => {
        await gateway.openSession('owner-account-id', 'instagram');

        await busy(gateway.openSession('bob', 'instagram'));
        // An account that is not the Owner's is nobody's `admin`.
        await busy(gateway.openSession('admin-account-id', 'instagram'));
      });
    });

    it('gives the display back when the open that took it fails', async () => {
      prisma.browserSession.upsert.mockRejectedValueOnce(
        new Error('database is away'),
      );
      await expect(gateway.openSession('alice', 'instagram')).rejects.toThrow(
        'database is away',
      );

      const bobs = await gateway.openSession('bob', 'instagram');

      expect(bobs.session.userId).toBe('bob');
    });
  });

  describe('expireIdleSessions', () => {
    it('marks Idle/Active rows older than the cutoff as Expired', async () => {
      await gateway.openSession('alice', 'a');
      const old = await gateway.openSession('alice', 'b');

      // Backdate one row to simulate an idle session.
      prisma.rows[old.session.id].lastUsedAt = new Date(
        Date.now() - 60 * 60 * 1000,
      );

      const expired = await gateway.expireIdleSessions(30);
      expect(expired).toBe(1);
      const after = await gateway.findAll({ userId: 'alice' });
      const oldRow = after.find((r) => r.id === old.session.id)!;
      expect(oldRow.status).toBe(BrowserSessionStatusTypes.Expired);
    });

    it("leaves NeedsLogin sessions alone (user is mid-login, don't reset state)", async () => {
      const conn = await gateway.openSession('alice', 'needslogin');
      await gateway.setStatus(
        'alice',
        conn.session.id,
        BrowserSessionStatusTypes.NeedsLogin,
      );
      prisma.rows[conn.session.id].lastUsedAt = new Date(
        Date.now() - 60 * 60 * 1000,
      );

      const expired = await gateway.expireIdleSessions(30);
      expect(expired).toBe(0);
      const row = prisma.rows[conn.session.id];
      expect(row.status).toBe(BrowserSessionStatusTypes.NeedsLogin);
    });

    it('leaves already-Expired sessions alone (idempotent)', async () => {
      const conn = await gateway.openSession('alice', 'expired');
      prisma.rows[conn.session.id].lastUsedAt = new Date(
        Date.now() - 60 * 60 * 1000,
      );
      await gateway.expireIdleSessions(30);
      // Second call should be a no-op for the same row.
      const second = await gateway.expireIdleSessions(30);
      expect(second).toBe(0);
    });
  });
});
