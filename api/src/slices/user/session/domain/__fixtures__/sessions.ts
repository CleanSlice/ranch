import type { ConfigService } from '@nestjs/config';
import type { IPruneSessionsBefore, ISessionGateway } from '../session.gateway';
import { SessionService } from '../session.service';
import type {
  ICreateSessionData,
  ISessionData,
  SessionSurface,
} from '../session.types';

/**
 * The real `SessionService` over session rows in memory, for the specs that
 * ask what a change to an account does to its sessions (RANCH-79): the
 * session slice's own, the user routes and tools, the bearer guard and the
 * chat surface. The gateway does what `SessionGateway` does to its table,
 * one row at a time.
 */
export function memorySessionGateway() {
  const rows = new Map<string, ISessionData>();
  let seq = 0;

  const gateway = {
    create: (data: ICreateSessionData) => {
      const now = new Date();
      const row: ISessionData = {
        id: `session-${++seq}`,
        userId: data.userId,
        secretHash: data.secretHash,
        expiresAt: data.expiresAt,
        absoluteExpiresAt: data.absoluteExpiresAt,
        lastSeenAt: now,
        revokedAt: null,
        userAgent: data.userAgent ?? null,
        surface: data.surface,
        createdAt: now,
        updatedAt: now,
      };
      rows.set(row.id, row);
      return Promise.resolve(row);
    },
    findByHash: (secretHash: string) =>
      Promise.resolve(
        [...rows.values()].find((r) => r.secretHash === secretHash) ?? null,
      ),
    findById: (id: string) => Promise.resolve(rows.get(id) ?? null),
    touch: (id: string, expiresAt: Date) => {
      const next = { ...rows.get(id)!, expiresAt, lastSeenAt: new Date() };
      rows.set(id, next);
      return Promise.resolve(next);
    },
    revoke: (id: string) => {
      const row = rows.get(id);
      if (row && !row.revokedAt) {
        rows.set(id, { ...row, revokedAt: new Date() });
      }
      return Promise.resolve();
    },
    revokeAllForUser: (userId: string, exceptSessionId?: string) => {
      const ended: string[] = [];
      for (const [id, row] of rows) {
        if (row.userId !== userId || row.revokedAt) continue;
        if (exceptSessionId !== undefined && id === exceptSessionId) continue;
        rows.set(id, { ...row, revokedAt: new Date() });
        ended.push(id);
      }
      return Promise.resolve(ended);
    },
    findRevokedSince: (since: Date) =>
      Promise.resolve(
        [...rows.values()].flatMap((row) =>
          row.revokedAt && row.revokedAt >= since
            ? [{ id: row.id, endedAt: row.revokedAt }]
            : [],
        ),
      ),
    pruneForUser: (userId: string, before: IPruneSessionsBefore) => {
      let removed = 0;
      for (const [id, row] of rows) {
        if (row.userId !== userId) continue;
        if (
          (row.absoluteExpiresAt < before.absoluteBefore && !row.revokedAt) ||
          (row.revokedAt && row.revokedAt < before.revokedBefore)
        ) {
          rows.delete(id);
          removed++;
        }
      }
      return Promise.resolve(removed);
    },
  };

  return { gateway: gateway as unknown as ISessionGateway, rows };
}

/**
 * For a spec that builds a guard or a service and is not about sessions:
 * the session service of an installation where none has been ended.
 */
export function noSessionsEnded(): SessionService {
  return {
    endedKnown: true,
    isEnded: () => false,
    wasEnded: () => Promise.resolve(false),
  } as unknown as SessionService;
}

export interface ISessionHarness {
  service: SessionService;
  gateway: ISessionGateway;
  rows: Map<string, ISessionData>;
  // The three below are properties, not methods: a spec takes them out of the
  // harness by name, and none of them reads `this`.
  /** Sign `userId` in once more; the id of the new session. */
  open: (userId: string, surface?: SessionSurface | null) => Promise<string>;
  /** Whether the row is still a live session. False for an unknown id. */
  live: (sessionId: string) => boolean;
  /** The ids of this account's live sessions, in the order they were opened. */
  liveOf: (userId: string) => string[];
}

/** `env`: what `ConfigService` answers, `JWT_EXPIRES_IN` included. */
export function sessionHarness(
  env: Record<string, string> = {},
): ISessionHarness {
  const { gateway, rows } = memorySessionGateway();
  const service = new SessionService(gateway, {
    get: (key: string) => env[key],
  } as unknown as ConfigService);
  // An installation that has started with nothing to read back. A spec
  // about a start builds its own service over `gateway`.
  (service as unknown as { endedLoaded: boolean }).endedLoaded = true;
  const live = (sessionId: string) => {
    const row = rows.get(sessionId);
    return row ? service.isLive(row) : false;
  };
  return {
    service,
    gateway,
    rows,
    open: async (userId, surface = 'admin') =>
      (await service.create(userId, surface)).sessionId,
    live,
    liveOf: (userId) =>
      [...rows.values()]
        .filter((row) => row.userId === userId && live(row.id))
        .map((row) => row.id),
  };
}
