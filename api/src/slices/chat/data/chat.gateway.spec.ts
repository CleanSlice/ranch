import { ChatGateway } from './chat.gateway';
import { ChatMapper } from './chat.mapper';
import { IChatActivity, IChatReconcileInput } from '../domain';

type Row = Record<string, unknown>;
// What a transaction wrote, as steps that take it back. Present only inside
// `$transaction(fn)`; a write outside one is kept as it always was.
type Undo = Array<() => void>;

const remember = (
  undo: Undo | undefined,
  store: Record<string, Row>,
  key: string,
) => {
  if (!undo) return;
  const before = store[key] ? { ...store[key] } : undefined;
  undo.push(() => {
    if (before) store[key] = before;
    else delete store[key];
  });
};

const uniqueViolation = () =>
  Object.assign(new Error('Unique constraint failed'), { code: 'P2002' });

const hourKey = (sessionId: string, hour: Date) =>
  `${sessionId}|${hour.getTime()}`;

// In-memory Prisma stub — mirrors ranch's browser.gateway.spec pattern.
function makePrismaStub() {
  const rows: Record<string, Row> = {};
  // ChatActivityHour, by (sessionId, hour).
  const hours: Record<string, Row> = {};

  const matches = (
    r: Record<string, unknown>,
    where: Record<string, unknown> = {},
  ) => {
    if (where.agentId && r.agentId !== where.agentId) return false;
    if (where.channel !== undefined) {
      const c = where.channel as string | { not?: string };
      if (typeof c === 'string' && r.channel !== c) return false;
      if (typeof c === 'object' && c.not !== undefined && r.channel === c.not)
        return false;
    }
    if (where.archived !== undefined && r.archived !== where.archived)
      return false;
    return true;
  };

  const chatSession = {
    findUnique: jest.fn(async ({ where }: { where: Record<string, any> }) => {
      if (where.id) return rows[where.id as string] ?? null;
      if (where.agentId_sessionKey) {
        const { agentId, sessionKey } = where.agentId_sessionKey;
        return (
          Object.values(rows).find(
            (r) => r.agentId === agentId && r.sessionKey === sessionKey,
          ) ?? null
        );
      }
      return null;
    }),
    create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => {
      // Enforce @@unique([agentId, sessionKey]), as createMany does below.
      const clash = Object.values(rows).find(
        (r) => r.agentId === data.agentId && r.sessionKey === data.sessionKey,
      );
      if (clash) throw uniqueViolation();
      rows[data.id as string] = {
        summary: null,
        summaryAt: null,
        insights: null,
        lastIndexedEventId: null,
        // No default in the schema: a new conversation is due.
        activityRebuiltAt: null,
        title: null,
        createdAt: new Date(0),
        updatedAt: new Date(0),
        ...data,
      };
      return rows[data.id as string];
    }),
    // INSERT … ON CONFLICT DO NOTHING: a row that is already there is not an
    // error, it is a count of 0. What recordActivity creates a conversation
    // with, so that losing the race to create it (or a repeated event) does
    // not end the transaction the way an error would.
    createMany: jest.fn(
      async (
        {
          data,
          skipDuplicates,
        }: { data: Row | Row[]; skipDuplicates?: boolean },
        undo?: Undo,
      ) => {
        let count = 0;
        for (const d of Array.isArray(data) ? data : [data]) {
          const clash = Object.values(rows).find(
            (r) => r.agentId === d.agentId && r.sessionKey === d.sessionKey,
          );
          if (clash) {
            if (skipDuplicates) continue;
            throw uniqueViolation();
          }
          remember(undo, rows, d.id as string);
          rows[d.id as string] = {
            summary: null,
            summaryAt: null,
            insights: null,
            lastIndexedEventId: null,
            activityRebuiltAt: null,
            title: null,
            createdAt: new Date(0),
            updatedAt: new Date(0),
            ...d,
          };
          count++;
        }
        return { count };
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
        rows[where.id] = { ...rows[where.id], ...data };
        return rows[where.id];
      },
    ),
    updateMany: jest.fn(
      async (
        {
          where,
          data,
        }: {
          where: Record<string, any>;
          data: Record<string, any>;
        },
        undo?: Undo,
      ) => {
        let count = 0;
        for (const r of Object.values(rows)) {
          if (where.agentId && r.agentId !== where.agentId) continue;
          if (where.sessionKey && r.sessionKey !== where.sessionKey) continue;
          // The watermark, compared as SQL compares it: a NULL column is
          // neither equal nor unequal to a value, so `NOT (col = x)` and
          // `col <> x` both leave a NULL row out. A fake that used `!==`
          // here let a real bug through: a conversation the reconcile
          // created (no watermark) never took a live event.
          const mark = r.lastIndexedEventId as string | null;
          if (
            where.NOT?.lastIndexedEventId !== undefined &&
            (mark === null || mark === where.NOT.lastIndexedEventId)
          )
            continue;
          if (Array.isArray(where.OR)) {
            const admitted = (
              where.OR as Array<{
                lastIndexedEventId?: null | { not?: string };
              }>
            ).some((branch) => {
              const cond = branch.lastIndexedEventId;
              if (cond === null) return mark === null;
              if (cond?.not !== undefined)
                return mark !== null && mark !== cond.not;
              return false;
            });
            if (!admitted) continue;
          }
          remember(undo, rows, r.id as string);
          for (const [k, v] of Object.entries(data)) {
            if (v && typeof v === 'object' && 'increment' in v) {
              r[k] = ((r[k] as number) ?? 0) + (v.increment as number);
            } else {
              r[k] = v;
            }
          }
          count++;
        }
        return { count };
      },
    ),
    deleteMany: jest.fn(async ({ where }: { where: Record<string, any> }) => {
      let count = 0;
      for (const [id, r] of Object.entries(rows)) {
        if (where.agentId && r.agentId !== where.agentId) continue;
        if (where.sessionKey && r.sessionKey !== where.sessionKey) continue;
        if (where.id?.in && !(where.id.in as string[]).includes(id)) continue;
        delete rows[id];
        count++;
      }
      return { count };
    }),
    findMany: jest.fn(
      async ({
        where,
        skip = 0,
        take = 1000,
      }: {
        where?: Record<string, unknown>;
        skip?: number;
        take?: number;
      }) => {
        const list = Object.values(rows)
          .filter((r) => matches(r, where))
          .sort(
            (a, b) =>
              (b.lastMessageAt as Date).getTime() -
              (a.lastMessageAt as Date).getTime(),
          );
        return list.slice(skip, skip + take);
      },
    ),
    count: jest.fn(
      async ({ where }: { where?: Record<string, unknown> }) =>
        Object.values(rows).filter((r) => matches(r, where)).length,
    ),
  };

  const feedback: Record<string, Record<string, any>> = {};
  const fbMatch = (r: Record<string, any>, w: Record<string, any>) =>
    r.sessionId === w.sessionId &&
    (w.messageId === undefined || r.messageId === w.messageId) &&
    (w.authorId === undefined || r.authorId === w.authorId);

  const chatFeedback = {
    upsert: jest.fn(
      async ({
        where,
        create,
        update,
      }: {
        where: { sessionId_messageId_authorId: Record<string, any> };
        create: Record<string, any>;
        update: Record<string, any>;
      }) => {
        const key = where.sessionId_messageId_authorId;
        const existing = Object.values(feedback).find(
          (r) =>
            r.sessionId === key.sessionId &&
            r.messageId === key.messageId &&
            r.authorId === key.authorId,
        );
        if (existing) return Object.assign(existing, update);
        feedback[create.id as string] = {
          comment: null,
          createdAt: new Date(0),
          ...create,
        };
        return feedback[create.id as string];
      },
    ),
    deleteMany: jest.fn(async ({ where }: { where: Record<string, any> }) => {
      let count = 0;
      for (const [id, r] of Object.entries(feedback)) {
        if (fbMatch(r, where)) {
          delete feedback[id];
          count++;
        }
      }
      return { count };
    }),
    findMany: jest.fn(async ({ where }: { where: Record<string, any> }) =>
      Object.values(feedback).filter((r) => fbMatch(r, where)),
    ),
  };

  const chatActivityHour = {
    upsert: jest.fn(
      async (
        {
          where,
          create,
          update,
        }: {
          where: { sessionId_hour: { sessionId: string; hour: Date } };
          create: Row;
          update: Record<string, { increment: number }>;
        },
        undo?: Undo,
      ) => {
        const { sessionId, hour } = where.sessionId_hour;
        const key = hourKey(sessionId, hour);
        remember(undo, hours, key);
        const existing = hours[key];
        if (!existing) {
          hours[key] = { userMessages: 0, agentMessages: 0, ...create };
          return hours[key];
        }
        for (const [k, v] of Object.entries(update)) {
          existing[k] = (existing[k] as number) + v.increment;
        }
        return existing;
      },
    ),
  };

  // The models as a transaction sees them: the same store, with every write
  // noted so that a throw takes all of them back, as a rollback does.
  const inTransaction = (undo: Undo) => ({
    chatSession: {
      findUniqueOrThrow: async (args: { where: Record<string, any> }) => {
        const found = await chatSession.findUnique(args);
        if (!found) throw new Error('No ChatSession found');
        return found;
      },
      updateMany: (args: Parameters<typeof chatSession.updateMany>[0]) =>
        chatSession.updateMany(args, undo),
      createMany: (args: Parameters<typeof chatSession.createMany>[0]) =>
        chatSession.createMany(args, undo),
    },
    chatActivityHour: {
      upsert: (args: Parameters<typeof chatActivityHour.upsert>[0]) =>
        chatActivityHour.upsert(args, undo),
    },
  });

  const prisma = {
    chatSession,
    chatFeedback,
    chatActivityHour,
    $transaction: jest.fn(
      async (
        work:
          | Promise<unknown>[]
          | ((tx: ReturnType<typeof inTransaction>) => Promise<unknown>),
        // How long it may wait for a connection and run. Nothing waits in
        // this fake; it is taken so that the calls record it.
        _options?: { maxWait?: number; timeout?: number },
      ) => {
        if (Array.isArray(work)) return Promise.all(work);
        const undo: Undo = [];
        try {
          return await work(inTransaction(undo));
        } catch (err) {
          while (undo.length) undo.pop()!();
          throw err;
        }
      },
    ),
  };
  return { prisma, rows, hours, feedback };
}

function input(over: Partial<IChatReconcileInput> = {}): IChatReconcileInput {
  return {
    agentId: 'agent-1',
    sessionKey: 'bridle:admin',
    channel: 'bridle',
    externalUserId: 'admin',
    title: null,
    archived: false,
    size: 100,
    lastMessageAt: new Date(1000),
    preview: 'hi',
    lastRole: 'user',
    messageCount: 4,
    userMessageCount: 2,
    ...over,
  };
}

function newGateway() {
  const { prisma, rows, hours } = makePrismaStub();
  const gw = new ChatGateway(
    prisma as unknown as ConstructorParameters<typeof ChatGateway>[0],
    new ChatMapper(),
  );
  return { gw, rows, hours, prisma };
}

describe('ChatGateway.reconcileUpsert', () => {
  it('creates a row on first index with the file counts as the floor', async () => {
    const { gw } = newGateway();
    const s = await gw.reconcileUpsert(
      input({ messageCount: 4, userMessageCount: 2 }),
    );
    expect(s.messageCount).toBe(4);
    expect(s.userMessageCount).toBe(2);
    expect(s.lastIndexedSize).toBe(100);
  });

  it('never lowers counts after compaction shrinks the file, but refreshes preview/lastMessageAt', async () => {
    const { gw } = newGateway();
    await gw.reconcileUpsert(
      input({ messageCount: 40, userMessageCount: 20, size: 5000 }),
    );

    // Compaction shrank the file → fewer viewable messages, newer last message.
    const after = await gw.reconcileUpsert(
      input({
        messageCount: 12,
        userMessageCount: 6,
        size: 900,
        preview: 'latest',
        lastMessageAt: new Date(2000),
      }),
    );

    expect(after.messageCount).toBe(40); // monotonic — not lowered
    expect(after.userMessageCount).toBe(20);
    expect(after.preview).toBe('latest'); // freshness refreshed
    expect(after.lastMessageAt).toEqual(new Date(2000));
    expect(after.lastIndexedSize).toBe(900);
  });

  it('raises counts when the file grew', async () => {
    const { gw } = newGateway();
    await gw.reconcileUpsert(input({ messageCount: 4, userMessageCount: 2 }));
    const after = await gw.reconcileUpsert(
      input({ messageCount: 9, userMessageCount: 5 }),
    );
    expect(after.messageCount).toBe(9);
    expect(after.userMessageCount).toBe(5);
  });

  // The settle pass takes a conversation exactly when activityRebuiltAt is
  // null (CLEAN-261). The reconcile only comes back to a row whose file
  // changed, so there is something in the transcript the pass has not read.
  it('makes an existing conversation due for the settle pass again', async () => {
    const { gw, rows } = newGateway();
    const first = await gw.reconcileUpsert(input());
    rows[first.id].activityRebuiltAt = new Date(5000);

    await gw.reconcileUpsert(
      input({ size: 900, messageCount: 5, lastMessageAt: new Date(6000) }),
    );

    expect(rows[first.id].activityRebuiltAt).toBeNull();
  });

  it('creates a conversation due, by leaving the column to the database', async () => {
    const { gw, rows } = newGateway();
    const mapper = new ChatMapper();

    const created = await gw.reconcileUpsert(input());

    expect(rows[created.id].activityRebuiltAt).toBeNull();
    expect(mapper.toCreate(input())).not.toHaveProperty('activityRebuiltAt');
    expect(mapper.toActivityCreate('agent-1', activity())).not.toHaveProperty(
      'activityRebuiltAt',
    );
  });
});

function activity(over: Partial<IChatActivity> = {}): IChatActivity {
  return {
    sessionKey: 'bridle:admin',
    channel: 'bridle',
    externalUserId: 'admin',
    eventId: 'ev-1',
    role: 'user',
    ts: 2000,
    preview: 'hi',
    ...over,
  };
}

describe('ChatGateway.recordActivity', () => {
  it('creates the row on the first activity with count 1', async () => {
    const { gw } = newGateway();
    await gw.recordActivity(
      'agent-1',
      activity({ role: 'user', preview: 'first' }),
    );
    const { items } = await gw.list({ agentId: 'agent-1' });
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      messageCount: 1,
      userMessageCount: 1,
      preview: 'first',
      lastRole: 'user',
    });
  });

  it('increments monotonic counts and refreshes freshness on later activities', async () => {
    const { gw } = newGateway();
    await gw.recordActivity(
      'agent-1',
      activity({ eventId: 'e1', role: 'user' }),
    );
    await gw.recordActivity(
      'agent-1',
      activity({
        eventId: 'e2',
        role: 'assistant',
        preview: 'reply',
        ts: 3000,
      }),
    );
    const s = (await gw.list({ agentId: 'agent-1' })).items[0];
    expect(s.messageCount).toBe(2);
    expect(s.userMessageCount).toBe(1); // only the user event counted
    expect(s.preview).toBe('reply');
    expect(s.lastRole).toBe('assistant');
  });

  it('is idempotent for a repeated eventId (socket retry)', async () => {
    const { gw } = newGateway();
    await gw.recordActivity('agent-1', activity({ eventId: 'dup' }));
    await gw.recordActivity('agent-1', activity({ eventId: 'dup' }));
    const s = (await gw.list({ agentId: 'agent-1' })).items[0];
    expect(s.messageCount).toBe(1);
  });
});

/**
 * Who is due for the settle pass (CLEAN-261): a conversation whose
 * activityRebuiltAt is null, and only that. So the live write has to clear
 * the stamp whenever it counts an event, in the statement that counts it.
 */
describe('ChatGateway.recordActivity, and the settle pass', () => {
  const STAMP = new Date('2026-11-20T11:00:00Z');

  it('makes a settled conversation due again with the event it counts', async () => {
    const { gw, rows, prisma } = newGateway();
    await gw.recordActivity('agent-1', activity({ eventId: 'e1' }));
    const [session] = Object.values(rows);
    session.activityRebuiltAt = STAMP;
    prisma.chatSession.updateMany.mockClear();

    await gw.recordActivity(
      'agent-1',
      activity({ eventId: 'e2', role: 'assistant' }),
    );

    expect(session.messageCount).toBe(2);
    expect(session.activityRebuiltAt).toBeNull();
    // With the increment, not after it: one statement.
    expect(prisma.chatSession.updateMany).toHaveBeenCalledTimes(1);
    expect(prisma.chatSession.updateMany.mock.calls[0][0].data).toMatchObject({
      messageCount: { increment: 1 },
      activityRebuiltAt: null,
    });
  });

  it('leaves the stamp of a settled conversation alone for a repeated event', async () => {
    const { gw, rows } = newGateway();
    const event = activity({ eventId: 'dup' });
    await gw.recordActivity('agent-1', event);
    const [session] = Object.values(rows);
    session.activityRebuiltAt = STAMP;

    await gw.recordActivity('agent-1', event);

    expect(session.messageCount).toBe(1);
    expect(session.activityRebuiltAt).toEqual(STAMP);
  });

  it('puts the stamp back when the event could not be counted', async () => {
    const { gw, rows, prisma } = newGateway();
    await gw.recordActivity('agent-1', activity({ eventId: 'e1' }));
    Object.values(rows)[0].activityRebuiltAt = STAMP;
    prisma.chatActivityHour.upsert.mockImplementationOnce(async () => {
      throw new Error('connection lost');
    });

    await expect(
      gw.recordActivity('agent-1', activity({ eventId: 'e2' })),
    ).rejects.toThrow('connection lost');

    // Rolled back with the totals. The message is in the transcript all the
    // same, and the reconcile is what makes the conversation due for it.
    expect(Object.values(rows)[0].activityRebuiltAt).toEqual(STAMP);
  });

  it('creates a conversation due', async () => {
    const { gw, rows } = newGateway();

    await gw.recordActivity('agent-1', activity());

    expect(Object.values(rows)[0].activityRebuiltAt).toBeNull();
  });
});

/**
 * Activity by the hour (CLEAN-261, spec 038 contracts/collection.md section
 * 2). The hour is written with the lifetime totals or not at all, so the two
 * can never disagree about what was counted.
 */
describe('ChatGateway.recordActivity, by the hour', () => {
  const at = (iso: string) => Date.parse(iso);
  const sum = (list: Row[], field: string) =>
    list.reduce((n, r) => n + (r[field] as number), 0);

  // Section 2's invariant, for every conversation in the store.
  const expectHoursToEqualTotals = (
    rows: Record<string, Row>,
    hours: Record<string, Row>,
  ) => {
    for (const session of Object.values(rows)) {
      const own = Object.values(hours).filter(
        (h) => h.sessionId === session.id,
      );
      expect(sum(own, 'userMessages')).toBe(session.userMessageCount);
      expect(sum(own, 'userMessages') + sum(own, 'agentMessages')).toBe(
        session.messageCount,
      );
    }
  };

  it('creates the conversation and its hour on the first event, with whose it is copied', async () => {
    const { gw, rows, hours } = newGateway();

    await gw.recordActivity(
      'agent-1',
      activity({
        sessionKey: 'telegram:42',
        channel: 'telegram',
        externalUserId: '42',
        ts: at('2026-11-20T09:41:07Z'),
      }),
    );

    const [session] = Object.values(rows);
    expect(Object.values(hours)).toEqual([
      {
        sessionId: session.id,
        hour: new Date('2026-11-20T09:00:00Z'),
        agentId: 'agent-1',
        channel: 'telegram',
        externalUserId: '42',
        userMessages: 1,
        agentMessages: 0,
      },
    ]);
  });

  it('moves the conversation on for a scheduled prompt and counts it nowhere (RANCH-105)', async () => {
    const { gw, rows, hours } = newGateway();
    // First as the event that creates the row, then on an existing one.
    await gw.recordActivity(
      'agent-1',
      activity({ eventId: 'e1', ts: 1000, scheduled: true, preview: 'topics' }),
    );
    expect(Object.values(rows)[0]).toMatchObject({
      messageCount: 0,
      userMessageCount: 0,
      preview: 'topics',
    });
    await gw.recordActivity('agent-1', activity({ eventId: 'e2', ts: 2000 }));
    await gw.recordActivity(
      'agent-1',
      activity({ eventId: 'e3', ts: 3000, scheduled: true, preview: 'again' }),
    );

    expect(Object.values(rows)[0]).toMatchObject({
      messageCount: 1,
      userMessageCount: 1,
      preview: 'again',
      lastIndexedEventId: 'e3',
    });
    expectHoursToEqualTotals(rows, hours);
  });

  it('adds a new event to the lifetime totals and to its hour in one transaction', async () => {
    const { gw, rows, hours, prisma } = newGateway();
    await gw.recordActivity(
      'agent-1',
      activity({ eventId: 'e1', ts: at('2026-11-20T09:10:00Z') }),
    );
    prisma.$transaction.mockClear();

    await gw.recordActivity(
      'agent-1',
      activity({
        eventId: 'e2',
        role: 'assistant',
        ts: at('2026-11-20T09:10:30Z'),
      }),
    );

    // One transaction holds both writes: there is no moment at which one is
    // in the database without the other.
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(typeof prisma.$transaction.mock.calls[0][0]).toBe('function');
    const [session] = Object.values(rows);
    expect(session).toMatchObject({ messageCount: 2, userMessageCount: 1 });
    expect(Object.values(hours)).toEqual([
      expect.objectContaining({
        hour: new Date('2026-11-20T09:00:00Z'),
        userMessages: 1,
        agentMessages: 1,
      }),
    ]);
  });

  // Prisma gives an interactive transaction 2 s to get a connection and 5 s
  // to run. This one is started for every message and nobody waits for it:
  // a burst larger than the pool lost the events at the back of the queue,
  // from the lifetime totals too. It queues, as the bare statement it
  // replaced did.
  it('lets the transaction wait 15 s for a connection, and run as long, on every attempt', async () => {
    const { gw, prisma } = newGateway();
    const patient = { maxWait: 15_000, timeout: 15_000 };

    await gw.recordActivity('agent-1', activity({ eventId: 'e1' }));

    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(prisma.$transaction).toHaveBeenCalledWith(
      expect.any(Function),
      patient,
    );

    // The retry after a unique-key race is a transaction of its own.
    prisma.$transaction.mockClear();
    prisma.chatActivityHour.upsert.mockImplementationOnce(async () => {
      throw uniqueViolation();
    });
    await gw.recordActivity('agent-1', activity({ eventId: 'e2' }));

    expect(prisma.$transaction).toHaveBeenCalledTimes(2);
    expect(prisma.$transaction).toHaveBeenNthCalledWith(
      1,
      expect.any(Function),
      patient,
    );
    expect(prisma.$transaction).toHaveBeenNthCalledWith(
      2,
      expect.any(Function),
      patient,
    );
  });

  it('starts a new row when the conversation goes on into another hour', async () => {
    const { gw, rows, hours } = newGateway();
    await gw.recordActivity(
      'agent-1',
      activity({ eventId: 'e1', ts: at('2026-11-20T09:59:59Z') }),
    );
    await gw.recordActivity(
      'agent-1',
      activity({
        eventId: 'e2',
        role: 'assistant',
        ts: at('2026-11-20T10:00:00Z'),
      }),
    );

    expect(
      Object.values(hours).map((h) => [
        (h.hour as Date).toISOString(),
        h.userMessages,
        h.agentMessages,
      ]),
    ).toEqual([
      ['2026-11-20T09:00:00.000Z', 1, 0],
      ['2026-11-20T10:00:00.000Z', 0, 1],
    ]);
    expectHoursToEqualTotals(rows, hours);
  });

  it('changes neither the totals nor the hour for a repeated eventId', async () => {
    const { gw, rows, hours } = newGateway();
    const event = activity({ eventId: 'dup', ts: at('2026-11-20T09:10:00Z') });
    await gw.recordActivity('agent-1', event);
    const [session] = Object.values(rows);
    const before = { session: { ...session }, hours: structuredClone(hours) };

    await gw.recordActivity('agent-1', event);

    expect(session).toEqual(before.session);
    expect(hours).toEqual(before.hours);
  });

  it('counts a live event for a conversation the reconcile indexed, which has no watermark yet', async () => {
    const { gw, rows, hours } = newGateway();
    await gw.reconcileUpsert({
      agentId: 'agent-1',
      sessionKey: 'bridle:admin',
      channel: 'bridle',
      externalUserId: 'admin',
      title: null,
      archived: false,
      size: 100,
      lastMessageAt: new Date(at('2026-11-20T08:00:00Z')),
      preview: 'from the file',
      lastRole: 'assistant',
      messageCount: 6,
      userMessageCount: 3,
    });
    const [session] = Object.values(rows);
    expect(session.lastIndexedEventId).toBeNull();

    const event = activity({
      sessionKey: 'bridle:admin',
      externalUserId: 'admin',
      eventId: 'first-live',
      role: 'user',
      ts: at('2026-11-20T09:10:00Z'),
      preview: 'typed just now',
    });
    await gw.recordActivity('agent-1', event);

    expect(session.messageCount).toBe(7);
    expect(session.userMessageCount).toBe(4);
    expect(session.preview).toBe('typed just now');
    expect(session.lastMessageAt).toEqual(new Date(at('2026-11-20T09:10:00Z')));
    expect(session.lastIndexedEventId).toBe('first-live');
    expect(Object.values(hours)).toEqual([
      expect.objectContaining({
        sessionId: session.id,
        hour: new Date(at('2026-11-20T09:00:00Z')),
        userMessages: 1,
        agentMessages: 0,
      }),
    ]);

    // And the same event again is the one counted last: refused.
    await gw.recordActivity('agent-1', event);
    expect(session.messageCount).toBe(7);
    expect(Object.values(hours)[0].userMessages).toBe(1);
  });

  it('retries once when the hour row was created under it, and counts the event once', async () => {
    const { gw, rows, hours, prisma } = newGateway();
    await gw.recordActivity(
      'agent-1',
      activity({ eventId: 'e1', ts: at('2026-11-20T09:10:00Z') }),
    );
    prisma.$transaction.mockClear();
    prisma.chatActivityHour.upsert.mockImplementationOnce(async () => {
      throw uniqueViolation();
    });

    await gw.recordActivity(
      'agent-1',
      activity({
        eventId: 'e2',
        role: 'assistant',
        ts: at('2026-11-20T10:10:00Z'),
      }),
    );

    // The attempt that lost the race was rolled back whole, so the second
    // one is the only one that counted.
    expect(prisma.$transaction).toHaveBeenCalledTimes(2);
    const [session] = Object.values(rows);
    expect(session).toMatchObject({ messageCount: 2, userMessageCount: 1 });
    expect(Object.values(hours)).toHaveLength(2);
    expectHoursToEqualTotals(rows, hours);
  });

  it('gives up after that one retry, with nothing counted', async () => {
    const { gw, rows, hours, prisma } = newGateway();
    prisma.chatActivityHour.upsert.mockImplementation(async () => {
      throw uniqueViolation();
    });

    await expect(
      gw.recordActivity('agent-1', activity()),
    ).rejects.toMatchObject({ code: 'P2002' });

    expect(prisma.chatActivityHour.upsert).toHaveBeenCalledTimes(2);
    expect(rows).toEqual({});
    expect(hours).toEqual({});
  });

  it('rolls the lifetime increment back and tells the caller when the hour cannot be written', async () => {
    const { gw, rows, hours, prisma } = newGateway();
    await gw.recordActivity(
      'agent-1',
      activity({ eventId: 'e1', preview: 'first' }),
    );
    const [session] = Object.values(rows);
    const before = { session: { ...session }, hours: structuredClone(hours) };
    prisma.chatActivityHour.upsert.mockImplementationOnce(async () => {
      throw new Error('connection lost');
    });

    await expect(
      gw.recordActivity(
        'agent-1',
        activity({ eventId: 'e2', role: 'assistant', preview: 'reply' }),
      ),
    ).rejects.toThrow('connection lost');

    // Not retried: only a unique-key race is.
    expect(prisma.chatActivityHour.upsert).toHaveBeenCalledTimes(2);
    expect(Object.values(rows)).toEqual([before.session]);
    expect(hours).toEqual(before.hours);
  });

  it('does not leave a conversation behind when its first hour cannot be written', async () => {
    const { gw, rows, hours, prisma } = newGateway();
    prisma.chatActivityHour.upsert.mockImplementationOnce(async () => {
      throw new Error('connection lost');
    });

    await expect(gw.recordActivity('agent-1', activity())).rejects.toThrow(
      'connection lost',
    );

    expect(rows).toEqual({});
    expect(hours).toEqual({});
  });

  it('counts an event delivered again after its write failed', async () => {
    const { gw, rows, hours, prisma } = newGateway();
    await gw.recordActivity('agent-1', activity({ eventId: 'e1' }));
    prisma.chatActivityHour.upsert.mockImplementationOnce(async () => {
      throw new Error('connection lost');
    });
    const lost = activity({ eventId: 'e2', role: 'assistant' });
    await expect(gw.recordActivity('agent-1', lost)).rejects.toThrow();

    // The watermark went back with the totals, so the retry is not a repeat.
    await gw.recordActivity('agent-1', lost);

    expect(Object.values(rows)[0]).toMatchObject({ messageCount: 2 });
    expectHoursToEqualTotals(rows, hours);
  });

  it('keeps the hours equal to the totals after new, repeated and simultaneous deliveries', async () => {
    const { gw, rows, hours } = newGateway();
    const event = (eventId: string, role: 'user' | 'assistant', iso: string) =>
      activity({ eventId, role, ts: at(iso) });

    // Two different first events of one conversation at once: one creates
    // the row, the other finds it created and increments.
    await Promise.all([
      gw.recordActivity('agent-1', event('e1', 'user', '2026-11-20T09:58:00Z')),
      gw.recordActivity(
        'agent-1',
        event('e2', 'assistant', '2026-11-20T09:58:20Z'),
      ),
    ]);
    expect(Object.values(rows)).toHaveLength(1);
    expectHoursToEqualTotals(rows, hours);

    // Two different events of an existing conversation at once, across the
    // turn of the hour.
    await Promise.all([
      gw.recordActivity('agent-1', event('e3', 'user', '2026-11-20T09:59:50Z')),
      gw.recordActivity(
        'agent-1',
        event('e4', 'assistant', '2026-11-20T10:00:05Z'),
      ),
    ]);
    expectHoursToEqualTotals(rows, hours);

    // The last event again, alone and then twice at once.
    const last = event('e4', 'assistant', '2026-11-20T10:00:05Z');
    await gw.recordActivity('agent-1', last);
    await Promise.all([
      gw.recordActivity('agent-1', last),
      gw.recordActivity('agent-1', last),
    ]);

    // One event, delivered twice at once, of a conversation nobody has seen.
    const other = activity({
      sessionKey: 'bridle:user-2',
      externalUserId: 'user-2',
      eventId: 'x1',
      ts: at('2026-11-20T10:30:00Z'),
    });
    await Promise.all([
      gw.recordActivity('agent-1', other),
      gw.recordActivity('agent-1', other),
    ]);

    const [first, second] = Object.values(rows);
    expect(first).toMatchObject({ messageCount: 4, userMessageCount: 2 });
    expect(second).toMatchObject({ messageCount: 1, userMessageCount: 1 });
    expect(Object.values(hours)).toHaveLength(3);
    expectHoursToEqualTotals(rows, hours);
  });
});

/**
 * Closing a conversation (CLEAN-136). The row IS the conversation's record —
 * its id, its ratings, its summary — so it moves to the archived key instead
 * of being left behind as a hollow duplicate of the archived file.
 */
describe('ChatGateway.deleteSession', () => {
  it('removes the conversation’s row and says so', async () => {
    const { gw, rows } = newGateway();
    await gw.reconcileUpsert(input({ sessionKey: 'bridle:admin' }));
    await gw.reconcileUpsert(input({ sessionKey: 'bridle:user-2' }));

    expect(await gw.deleteSession('agent-1', 'bridle:admin')).toBe(true);

    expect(Object.values(rows).map((r) => r.sessionKey)).toEqual([
      'bridle:user-2',
    ]);
  });

  it('answers false, quietly, when the conversation was never indexed', async () => {
    const { gw } = newGateway();
    expect(await gw.deleteSession('agent-1', 'bridle:admin')).toBe(false);
  });

  it('leaves the same conversation key of another agent alone', async () => {
    const { gw, rows } = newGateway();
    await gw.reconcileUpsert(input({ agentId: 'agent-2' }));
    expect(await gw.deleteSession('agent-1', 'bridle:admin')).toBe(false);
    expect(Object.keys(rows)).toHaveLength(1);
  });
});

describe('ChatGateway.deleteSessions', () => {
  it('removes the rows named and counts them', async () => {
    const { gw, rows } = newGateway();
    const a = await gw.reconcileUpsert(input({ sessionKey: 'bridle:a' }));
    const b = await gw.reconcileUpsert(input({ sessionKey: 'bridle:b' }));
    await gw.reconcileUpsert(input({ sessionKey: 'bridle:c' }));

    expect(await gw.deleteSessions([a.id, b.id])).toBe(2);
    expect(Object.values(rows).map((r) => r.sessionKey)).toEqual(['bridle:c']);
  });

  it('does not ask the database about an empty list', async () => {
    const { gw, prisma } = newGateway();
    expect(await gw.deleteSessions([])).toBe(0);
    expect(prisma.chatSession.deleteMany).not.toHaveBeenCalled();
  });
});

describe('ChatGateway.archiveSession', () => {
  const ARCHIVED = 'bridle:admin.2026-10-02T09-14-03-512Z.archived';

  it('moves the live row to the archived key and keeps what it carries', async () => {
    const { gw, rows } = newGateway();
    const live = await gw.reconcileUpsert(input({ messageCount: 6 }));
    rows[live.id].summary = 'asked about billing';
    const settledAt = new Date(5000);
    rows[live.id].activityRebuiltAt = settledAt;

    await gw.archiveSession('agent-1', 'bridle:admin', ARCHIVED);

    const moved = await gw.findById(live.id);
    expect(moved?.sessionKey).toBe(ARCHIVED);
    expect(moved?.archived).toBe(true);
    expect(moved?.externalUserId).toBe('admin');
    expect(moved?.messageCount).toBe(6);
    expect(moved?.summary).toBe('asked about billing');
    // The row and its file move together, nothing was said: a settled
    // conversation stays settled.
    expect(rows[live.id].activityRebuiltAt).toEqual(settledAt);
    expect(Object.keys(rows)).toHaveLength(1);
  });

  it('does nothing, quietly, when the conversation was never indexed', async () => {
    const { gw, rows } = newGateway();

    await gw.archiveSession('agent-1', 'bridle:admin', ARCHIVED);

    expect(Object.keys(rows)).toHaveLength(0);
  });

  it('leaves the same conversation key of another agent alone', async () => {
    const { gw } = newGateway();
    const other = await gw.reconcileUpsert(input({ agentId: 'agent-2' }));
    await gw.reconcileUpsert(input());

    await gw.archiveSession('agent-1', 'bridle:admin', ARCHIVED);

    const untouched = await gw.findById(other.id);
    expect(untouched?.sessionKey).toBe('bridle:admin');
    expect(untouched?.archived).toBe(false);
  });

  it('lets the next conversation start a row of its own', async () => {
    const { gw, rows } = newGateway();
    await gw.reconcileUpsert(input());
    await gw.archiveSession('agent-1', 'bridle:admin', ARCHIVED);

    await gw.reconcileUpsert(input({ preview: 'new chat', messageCount: 1 }));

    expect(Object.keys(rows)).toHaveLength(2);
  });
});

describe('ChatGateway.list', () => {
  it('hides internal channel unless includeInternal, and returns total', async () => {
    const { gw } = newGateway();
    await gw.reconcileUpsert(
      input({
        sessionKey: 'bridle:a',
        channel: 'bridle',
        lastMessageAt: new Date(3000),
      }),
    );
    await gw.reconcileUpsert(
      input({
        sessionKey: 'telegram:b',
        channel: 'telegram',
        lastMessageAt: new Date(2000),
      }),
    );
    await gw.reconcileUpsert(
      input({
        sessionKey: 'internal:heartbeat',
        channel: 'internal',
        lastMessageAt: new Date(1000),
      }),
    );

    const visible = await gw.list({ agentId: 'agent-1' });
    expect(visible.total).toBe(2);
    expect(visible.items.map((i) => i.channel)).toEqual(['bridle', 'telegram']); // desc by lastMessageAt

    const all = await gw.list({ agentId: 'agent-1', includeInternal: true });
    expect(all.total).toBe(3);
  });

  // What the list was asked for, as Prisma saw it.
  const searchedFields = (
    prisma: ReturnType<typeof makePrismaStub>['prisma'],
  ) => {
    const calls = prisma.chatSession.findMany.mock.calls as unknown as [
      { where: { OR?: Record<string, unknown>[] } },
    ][];
    const where = calls[calls.length - 1][0].where;
    return (where.OR ?? []).map((condition) => Object.keys(condition)[0]);
  };

  it('searches title, preview and the end user’s id across everyone’s chats', async () => {
    const { gw, prisma } = newGateway();
    await gw.list({ search: 'anna' });
    expect(searchedFields(prisma)).toEqual([
      'title',
      'preview',
      'externalUserId',
    ]);
  });

  // CLEAN-248. In one person's own list the id matches every row or none:
  // a search that is a fragment of their id would return the whole list.
  it('leaves the id out of the search when the list is one end user’s', async () => {
    const { gw, prisma } = newGateway();
    await gw.list({ externalUserId: 'user-1', search: 'user' });
    expect(searchedFields(prisma)).toEqual(['title', 'preview']);
  });
});

describe('ChatGateway feedback', () => {
  const fb = (over: Record<string, unknown> = {}) => ({
    sessionId: 'c1',
    messageId: 'm1',
    rating: 1,
    source: 'admin',
    authorId: 'u1',
    ...over,
  });

  it('upserts then lists an author’s feedback', async () => {
    const { gw } = newGateway();
    await gw.upsertFeedback(fb({ rating: 1 }));
    const list = await gw.listFeedbackByAuthor('c1', 'u1');
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ messageId: 'm1', rating: 1 });
  });

  it('re-rating the same message updates in place (no duplicate row)', async () => {
    const { gw } = newGateway();
    await gw.upsertFeedback(fb({ rating: 1 }));
    await gw.upsertFeedback(fb({ rating: -1 }));
    const list = await gw.listFeedbackByAuthor('c1', 'u1');
    expect(list).toHaveLength(1);
    expect(list[0].rating).toBe(-1);
  });

  it('deleteFeedback clears it (toggle-off)', async () => {
    const { gw } = newGateway();
    await gw.upsertFeedback(fb());
    await gw.deleteFeedback('c1', 'm1', 'u1');
    expect(await gw.listFeedbackByAuthor('c1', 'u1')).toHaveLength(0);
  });

  it('scopes listing to the requesting author', async () => {
    const { gw } = newGateway();
    await gw.upsertFeedback(fb({ authorId: 'u1' }));
    await gw.upsertFeedback(fb({ authorId: 'u2', messageId: 'm2' }));
    expect(await gw.listFeedbackByAuthor('c1', 'u1')).toHaveLength(1);
    expect(await gw.listFeedbackByAuthor('c1', 'u2')).toHaveLength(1);
    expect(await gw.listFeedback('c1')).toHaveLength(2);
  });
});

// ── What a period view reads (CLEAN-258) ──────────────────────

type AgentScope = { in?: string[]; notIn?: string[] };

const inScope = (agentId: string, scope: AgentScope | undefined) =>
  (scope?.in === undefined || scope.in.includes(agentId)) &&
  (scope?.notIn === undefined || !scope.notIn.includes(agentId));

/** A condition the fake does not know fails the test; it never matches all. */
const onlyKnown = (where: Row, known: string[]) => {
  const unknown = Object.keys(where).filter((k) => !known.includes(k));
  if (unknown.length) {
    throw new Error(`the fake cannot answer: ${unknown.join(', ')}`);
  }
};

/**
 * Conversations and ratings as the period reads ask for them, with each
 * condition applied as Postgres applies it. `authorId` can be NULL, and a
 * NULL is equal to nothing: such a rating is nobody's.
 */
function makePeriodStub(sessions: Row[] = [], ratings: Row[] = []) {
  const agentOf = (sessionId: unknown) =>
    sessions.find((s) => s.id === sessionId)?.agentId as string | undefined;

  const ratingMatches = (
    r: Row,
    where: {
      authorId: string;
      createdAt: { gte: Date; lte: Date };
      session?: { agentId: AgentScope };
    },
  ) => {
    onlyKnown(where, ['authorId', 'createdAt', 'session']);
    if (where.session) onlyKnown(where.session, ['agentId']);
    const at = (r.createdAt as Date).getTime();
    if (r.authorId === null || r.authorId !== where.authorId) return false;
    if (at < where.createdAt.gte.getTime()) return false;
    if (at > where.createdAt.lte.getTime()) return false;
    if (!where.session) return true;
    // A rating always has its conversation (a foreign key), so the join
    // drops nothing by itself.
    const agentId = agentOf(r.sessionId);
    return agentId !== undefined && inScope(agentId, where.session.agentId);
  };

  const chatSession = {
    findMany: jest.fn(
      async ({
        where,
        select,
      }: {
        where: { id: { in: string[] }; agentId?: AgentScope };
        select: Record<string, boolean>;
      }) => {
        onlyKnown(where, ['id', 'agentId']);
        return sessions
          .filter(
            (s) =>
              where.id.in.includes(s.id as string) &&
              inScope(s.agentId as string, where.agentId),
          )
          .map((s) =>
            Object.fromEntries(Object.keys(select).map((k) => [k, s[k]])),
          );
      },
    ),
  };

  const chatFeedback = {
    // The installation's read (CLEAN-265): by time and agent, whoever the
    // author is. A rating with no author has no `authorId` to compare, and
    // nothing here compares one, so it is counted like any other.
    findMany: jest.fn(
      async ({
        where,
        select,
      }: {
        where: {
          createdAt: { gte: Date; lte: Date };
          session?: { agentId: AgentScope };
        };
        select: { rating: true; session: { select: { agentId: true } } };
      }) => {
        onlyKnown(where, ['createdAt', 'session']);
        if (where.session) onlyKnown(where.session, ['agentId']);
        onlyKnown(select, ['rating', 'session']);
        onlyKnown(select.session.select, ['agentId']);
        return ratings
          .filter((r) => {
            const at = (r.createdAt as Date).getTime();
            if (at < where.createdAt.gte.getTime()) return false;
            if (at > where.createdAt.lte.getTime()) return false;
            const agentId = agentOf(r.sessionId);
            // The foreign key: a rating without its conversation is no row.
            if (agentId === undefined) return false;
            return !where.session || inScope(agentId, where.session.agentId);
          })
          .map((r) => ({
            rating: r.rating,
            session: { agentId: agentOf(r.sessionId) },
          }));
      },
    ),
    groupBy: jest.fn(
      async ({
        by,
        where,
      }: {
        by: string[];
        where: Parameters<typeof ratingMatches>[1];
        _count: { _all: true };
      }) => {
        if (by.join() !== 'rating') throw new Error(`grouped by ${by.join()}`);
        const counts = new Map<number, number>();
        for (const r of ratings.filter((row) => ratingMatches(row, where))) {
          const rating = r.rating as number;
          counts.set(rating, (counts.get(rating) ?? 0) + 1);
        }
        return [...counts].map(([rating, n]) => ({
          rating,
          _count: { _all: n },
        }));
      },
    ),
    findFirst: jest.fn(
      async ({
        orderBy,
        select,
      }: {
        orderBy: { createdAt: 'asc' };
        select: Record<string, boolean>;
      }) => {
        if (orderBy.createdAt !== 'asc') throw new Error('not oldest first');
        const [first] = [...ratings].sort(
          (a, b) =>
            (a.createdAt as Date).getTime() - (b.createdAt as Date).getTime(),
        );
        if (!first) return null;
        return Object.fromEntries(
          Object.keys(select).map((k) => [k, first[k]]),
        );
      },
    ),
  };

  const prisma = { chatSession, chatFeedback };
  const gw = new ChatGateway(
    prisma as unknown as ConstructorParameters<typeof ChatGateway>[0],
    new ChatMapper(),
  );
  return { gw, prisma };
}

describe('ChatGateway.findSessionsByIds', () => {
  const session = (id: string, agentId: string, iso: string): Row => ({
    id,
    agentId,
    lastMessageAt: new Date(iso),
    preview: 'what the person wrote',
    summary: 'a summary',
  });

  it('returns each named conversation with its agent and last message time, and nothing that was said', async () => {
    const { gw, prisma } = makePeriodStub([
      session('c1', 'agent-1', '2026-11-26T09:15:00Z'),
      session('c2', 'agent-2', '2026-11-27T08:00:00Z'),
      session('c3', 'agent-1', '2026-11-20T08:00:00Z'),
    ]);

    const found = await gw.findSessionsByIds(['c2', 'c1', 'c-gone']);

    expect(found.sort((a, b) => a.id.localeCompare(b.id))).toEqual([
      {
        id: 'c1',
        agentId: 'agent-1',
        lastMessageAt: new Date('2026-11-26T09:15:00Z'),
      },
      {
        id: 'c2',
        agentId: 'agent-2',
        lastMessageAt: new Date('2026-11-27T08:00:00Z'),
      },
    ]);
    expect(prisma.chatSession.findMany.mock.calls[0][0].select).toEqual({
      id: true,
      agentId: true,
      lastMessageAt: true,
    });
  });

  it('leaves out a conversation with an agent outside the scope', async () => {
    const { gw } = makePeriodStub([
      session('c1', 'agent-1', '2026-11-26T09:15:00Z'),
      session('c2', 'agent-2', '2026-11-27T08:00:00Z'),
    ]);

    expect(
      (await gw.findSessionsByIds(['c1', 'c2'], { in: ['agent-1'] })).map(
        (s) => s.id,
      ),
    ).toEqual(['c1']);
    expect(
      (await gw.findSessionsByIds(['c1', 'c2'], { notIn: ['agent-1'] })).map(
        (s) => s.id,
      ),
    ).toEqual(['c2']);
  });

  it('asks nothing when no conversation is named', async () => {
    const { gw, prisma } = makePeriodStub();

    expect(await gw.findSessionsByIds([])).toEqual([]);
    expect(prisma.chatSession.findMany).not.toHaveBeenCalled();
  });

  it('asks in parts of at most 1000 ids, each id once', async () => {
    const ids = Array.from({ length: 2500 }, (_, i) => `c${i}`);
    const { gw, prisma } = makePeriodStub(
      ids.map((id) => session(id, 'agent-1', '2026-11-26T09:15:00Z')),
    );

    const found = await gw.findSessionsByIds([...ids, ...ids.slice(0, 10)]);

    expect(found).toHaveLength(2500);
    const asked = prisma.chatSession.findMany.mock.calls.map(
      ([args]) => args.where.id.in.length,
    );
    expect(asked).toEqual([1000, 1000, 500]);
  });
});

// What a person's statistics read of their conversations' summaries
// (CLEAN-270): by id, the ids the hour rows of the period named.
describe('ChatGateway.findOutcomesForSessions', () => {
  const session = (id: string, over: Row = {}): Row => ({
    id,
    agentId: 'agent-1',
    lastMessageAt: new Date('2026-11-26T09:15:00Z'),
    userMessageCount: 5,
    summaryAt: new Date('2026-11-26T10:20:00Z'),
    outcome: 'open',
    question: 'How do I change my plan?',
    topicIds: ['topic-billing'],
    insights: {
      topics: ['Billing'],
      sentiment: 'mixed',
      resolved: false,
      language: 'en',
    },
    // What the row also holds, and the read leaves where it is.
    title: 'a title',
    preview: 'what the person wrote',
    summary: 'the whole summary',
    ...over,
  });

  it('returns what the summary says of each conversation, with its agent and its last message', async () => {
    const { gw } = makePeriodStub([
      session('c1'),
      session('c2', {
        agentId: 'agent-2',
        userMessageCount: 2,
        summaryAt: null,
        outcome: null,
        question: null,
        topicIds: [],
        insights: null,
      }),
    ]);

    const found = await gw.findOutcomesForSessions(['c2', 'c1', 'c-gone']);

    expect(found.sort((a, b) => a.id.localeCompare(b.id))).toEqual([
      {
        id: 'c1',
        agentId: 'agent-1',
        lastMessageAt: new Date('2026-11-26T09:15:00Z'),
        userMessageCount: 5,
        summaryAt: new Date('2026-11-26T10:20:00Z'),
        outcome: 'open',
        question: 'How do I change my plan?',
        topicIds: ['topic-billing'],
        sentiment: 'mixed',
        language: 'en',
      },
      {
        id: 'c2',
        agentId: 'agent-2',
        lastMessageAt: new Date('2026-11-26T09:15:00Z'),
        userMessageCount: 2,
        summaryAt: null,
        outcome: null,
        question: null,
        topicIds: [],
        sentiment: null,
        language: null,
      },
    ]);
  });

  it('reads the columns of the summary’s judgments, and not the summary, the preview or the title', async () => {
    const { gw, prisma } = makePeriodStub([session('c1')]);

    const found = await gw.findOutcomesForSessions(['c1']);

    expect(prisma.chatSession.findMany.mock.calls[0][0].select).toEqual({
      id: true,
      agentId: true,
      lastMessageAt: true,
      userMessageCount: true,
      summaryAt: true,
      outcome: true,
      question: true,
      topicIds: true,
      insights: true,
    });
    const text = JSON.stringify(found);
    expect(text).not.toContain('the whole summary');
    expect(text).not.toContain('what the person wrote');
    expect(text).not.toContain('a title');
    // Of `insights` only the tone and the language are passed on.
    expect(text).not.toContain('Billing');
  });

  it('reads a tone or a language it does not know as none', async () => {
    const { gw } = makePeriodStub([
      session('c1', { insights: { sentiment: 'furious', language: 42 } }),
      session('c2', { insights: 'not an object' }),
      session('c3', { insights: { sentiment: 'negative', language: ' RU ' } }),
    ]);

    const found = await gw.findOutcomesForSessions(['c1', 'c2', 'c3']);

    expect(
      found
        .sort((a, b) => a.id.localeCompare(b.id))
        .map((s) => [s.sentiment, s.language]),
    ).toEqual([
      [null, null],
      [null, null],
      ['negative', 'ru'],
    ]);
  });

  it('leaves out a conversation with an agent outside the scope', async () => {
    const { gw } = makePeriodStub([
      session('c1'),
      session('c2', { agentId: 'agent-2' }),
    ]);

    expect(
      (await gw.findOutcomesForSessions(['c1', 'c2'], { in: ['agent-1'] })).map(
        (s) => s.id,
      ),
    ).toEqual(['c1']);
    expect(
      (
        await gw.findOutcomesForSessions(['c1', 'c2'], { notIn: ['agent-1'] })
      ).map((s) => s.id),
    ).toEqual(['c2']);
  });

  it('asks nothing when no conversation is named, and in parts of at most 1000 ids', async () => {
    const none = makePeriodStub();
    expect(await none.gw.findOutcomesForSessions([])).toEqual([]);
    expect(none.prisma.chatSession.findMany).not.toHaveBeenCalled();

    const ids = Array.from({ length: 2500 }, (_, i) => `c${i}`);
    const { gw, prisma } = makePeriodStub(ids.map((id) => session(id)));

    const found = await gw.findOutcomesForSessions([
      ...ids,
      ...ids.slice(0, 9),
    ]);

    expect(found).toHaveLength(2500);
    expect(
      prisma.chatSession.findMany.mock.calls.map(
        ([args]) => args.where.id.in.length,
      ),
    ).toEqual([1000, 1000, 500]);
  });
});

describe('ChatGateway.countFeedbackByAuthor', () => {
  const FROM = new Date('2026-11-20T22:00:00Z');
  const TO = new Date('2026-11-27T10:30:00Z');
  const SESSIONS: Row[] = [
    { id: 'c1', agentId: 'agent-1' },
    { id: 'c2', agentId: 'agent-2' },
  ];
  const rating = (
    sessionId: string,
    value: number,
    iso: string,
    authorId: string | null = 'u1',
  ): Row => ({ sessionId, rating: value, createdAt: new Date(iso), authorId });

  it('counts the author’s ratings up and down inside the range, both ends included', async () => {
    const { gw } = makePeriodStub(SESSIONS, [
      rating('c1', 1, '2026-11-20T22:00:00Z'),
      rating('c1', 1, '2026-11-25T09:00:00Z'),
      rating('c2', -1, '2026-11-27T10:30:00Z'),
      // Before the range and after it.
      rating('c1', 1, '2026-11-20T21:59:59Z'),
      rating('c1', -1, '2026-11-27T10:30:01Z'),
      // Somebody else's, and one that is nobody's.
      rating('c1', -1, '2026-11-25T09:00:00Z', 'u2'),
      rating('c1', -1, '2026-11-25T09:00:00Z', null),
    ]);

    expect(await gw.countFeedbackByAuthor('u1', FROM, TO)).toEqual({
      up: 2,
      down: 1,
    });
  });

  it('counts only ratings in conversations with agents inside the scope', async () => {
    const { gw } = makePeriodStub(SESSIONS, [
      rating('c1', 1, '2026-11-25T09:00:00Z'),
      rating('c2', -1, '2026-11-25T09:00:00Z'),
      rating('c2', -1, '2026-11-26T09:00:00Z'),
    ]);

    expect(
      await gw.countFeedbackByAuthor('u1', FROM, TO, { in: ['agent-1'] }),
    ).toEqual({ up: 1, down: 0 });
    expect(
      await gw.countFeedbackByAuthor('u1', FROM, TO, { notIn: ['agent-1'] }),
    ).toEqual({ up: 0, down: 2 });
    expect(await gw.countFeedbackByAuthor('u1', FROM, TO, { in: [] })).toEqual({
      up: 0,
      down: 0,
    });
  });

  it('answers zeros when the author rated nothing', async () => {
    const { gw } = makePeriodStub(SESSIONS, []);

    expect(await gw.countFeedbackByAuthor('u1', FROM, TO)).toEqual({
      up: 0,
      down: 0,
    });
  });

  // [authorId, createdAt] is the index: an equality and a range. With no
  // list of agents the conversation is not joined at all.
  it('asks by author and time alone when there is no list of agents', async () => {
    const { gw, prisma } = makePeriodStub(SESSIONS, []);

    await gw.countFeedbackByAuthor('u1', FROM, TO);

    expect(prisma.chatFeedback.groupBy).toHaveBeenCalledWith({
      by: ['rating'],
      where: { authorId: 'u1', createdAt: { gte: FROM, lte: TO } },
      _count: { _all: true },
    });
  });
});

describe('ChatGateway.feedbackByAgent', () => {
  const FROM = new Date('2026-10-29T00:00:00Z');
  const TO = new Date('2026-11-27T10:30:00Z');
  const SESSIONS: Row[] = [
    { id: 'c1', agentId: 'agent-1' },
    { id: 'c2', agentId: 'agent-1' },
    { id: 'c3', agentId: 'agent-2' },
    { id: 'c4', agentId: 'agent-3' },
  ];
  const rating = (
    sessionId: string,
    value: number,
    iso: string,
    authorId: string | null = 'u1',
  ): Row => ({ sessionId, rating: value, createdAt: new Date(iso), authorId });

  it('counts every rating and the ones that were down, by the agent of the conversation', async () => {
    const { gw } = makePeriodStub(SESSIONS, [
      rating('c1', 1, '2026-11-25T09:00:00Z'),
      rating('c1', -1, '2026-11-25T09:05:00Z'),
      // Another conversation of the same agent, another author.
      rating('c2', -1, '2026-11-26T09:00:00Z', 'u2'),
      rating('c3', 1, '2026-11-26T10:00:00Z'),
    ]);

    expect(await gw.feedbackByAgent(FROM, TO)).toEqual([
      { agentId: 'agent-1', rated: 3, down: 2 },
      { agentId: 'agent-2', rated: 1, down: 0 },
    ]);
  });

  it('takes both ends of the range and nothing outside it', async () => {
    const { gw } = makePeriodStub(SESSIONS, [
      rating('c1', -1, '2026-10-29T00:00:00Z'),
      rating('c1', -1, '2026-11-27T10:30:00Z'),
      rating('c1', -1, '2026-10-28T23:59:59Z'),
      rating('c1', -1, '2026-11-27T10:30:01Z'),
    ]);

    expect(await gw.feedbackByAgent(FROM, TO)).toEqual([
      { agentId: 'agent-1', rated: 2, down: 2 },
    ]);
  });

  // The personal read asks for one author and so never sees a rating with
  // none. This one is about the agent: whoever rated, the answer was rated.
  it('counts a rating nobody is recorded as the author of', async () => {
    const { gw } = makePeriodStub(SESSIONS, [
      rating('c3', -1, '2026-11-25T09:00:00Z', null),
    ]);

    expect(await gw.feedbackByAgent(FROM, TO)).toEqual([
      { agentId: 'agent-2', rated: 1, down: 1 },
    ]);
  });

  it('keeps to the agents of the scope', async () => {
    const { gw } = makePeriodStub(SESSIONS, [
      rating('c1', 1, '2026-11-25T09:00:00Z'),
      rating('c3', -1, '2026-11-25T09:00:00Z'),
      rating('c4', -1, '2026-11-25T09:00:00Z'),
    ]);

    expect(
      await gw.feedbackByAgent(FROM, TO, { in: ['agent-1', 'agent-2'] }),
    ).toEqual([
      { agentId: 'agent-1', rated: 1, down: 0 },
      { agentId: 'agent-2', rated: 1, down: 1 },
    ]);
    expect(await gw.feedbackByAgent(FROM, TO, { notIn: ['agent-1'] })).toEqual([
      { agentId: 'agent-2', rated: 1, down: 1 },
      { agentId: 'agent-3', rated: 1, down: 1 },
    ]);
    expect(await gw.feedbackByAgent(FROM, TO, { in: [] })).toEqual([]);
  });

  it('leaves out an agent nobody rated in the range', async () => {
    const { gw } = makePeriodStub(SESSIONS, []);

    expect(await gw.feedbackByAgent(FROM, TO)).toEqual([]);
  });

  // [createdAt] is the index. With no list of agents nothing else is in the
  // condition; the conversation is read only for its agent, and nothing of
  // the rating but its direction: no author, no comment, no message.
  it('asks by time alone when there is no list of agents, and reads the direction and the agent only', async () => {
    const { gw, prisma } = makePeriodStub(SESSIONS, []);

    await gw.feedbackByAgent(FROM, TO);

    expect(prisma.chatFeedback.findMany).toHaveBeenCalledWith({
      where: { createdAt: { gte: FROM, lte: TO } },
      select: { rating: true, session: { select: { agentId: true } } },
    });
  });
});

describe('ChatGateway.firstFeedbackAt', () => {
  it('is the time of the earliest rating there is', async () => {
    const { gw } = makePeriodStub(
      [],
      [
        { createdAt: new Date('2026-06-02T10:00:00Z'), rating: 1 },
        { createdAt: new Date('2026-03-14T08:30:00Z'), rating: -1 },
      ],
    );

    expect(await gw.firstFeedbackAt()).toEqual(
      new Date('2026-03-14T08:30:00Z'),
    );
  });

  it('is null while nobody has rated anything', async () => {
    const { gw } = makePeriodStub();

    expect(await gw.firstFeedbackAt()).toBeNull();
  });
});

// ── The summary batch (CLEAN-270, spec 038 research R7) ───────────

/** Stands for `prisma.chatSession.fields.summaryAt`: a column, not a value. */
const SUMMARY_AT = { column: 'summaryAt' };

/**
 * Conversations as the summary batch asks for them, each condition applied
 * as Postgres applies it: a comparison with a NULL `summaryAt` is not true.
 */
function makeInsightStub(sessions: Row[]) {
  const time = (value: unknown) => (value as Date).getTime();

  const branchMatches = (r: Row, branch: Record<string, any>) => {
    onlyKnown(branch, ['summaryAt', 'lastMessageAt', 'insightVersion']);
    if ('summaryAt' in branch) {
      if (branch.summaryAt !== null) throw new Error('summaryAt: only null');
      if (r.summaryAt !== null) return false;
    }
    if (branch.insightVersion) {
      onlyKnown(branch.insightVersion, ['lt']);
      if (!((r.insightVersion as number) < branch.insightVersion.lt))
        return false;
    }
    if (branch.lastMessageAt) {
      onlyKnown(branch.lastMessageAt, ['gt', 'gte']);
      const { gt, gte } = branch.lastMessageAt;
      if (gt !== undefined) {
        if (gt !== SUMMARY_AT) throw new Error('gt: only the summaryAt column');
        if (r.summaryAt === null) return false;
        if (!(time(r.lastMessageAt) > time(r.summaryAt))) return false;
      }
      if (gte !== undefined && !(time(r.lastMessageAt) >= time(gte)))
        return false;
    }
    return true;
  };

  const chatSession = {
    fields: { summaryAt: SUMMARY_AT },
    findMany: jest.fn(
      async ({
        where,
        orderBy,
        take,
      }: {
        where: Record<string, any>;
        orderBy: { lastMessageAt: 'desc' };
        take: number;
      }) => {
        onlyKnown(where, [
          'channel',
          'archived',
          'userMessageCount',
          'lastMessageAt',
          'OR',
          'NOT',
        ]);
        if (orderBy.lastMessageAt !== 'desc') {
          throw new Error('not newest first');
        }
        // NOT with a list: none of them may match. Each names one
        // conversation at one moment of it.
        const excluded = (where.NOT ?? []) as Record<string, any>[];
        for (const not of excluded) onlyKnown(not, ['id', 'lastMessageAt']);
        return sessions
          .filter((r) => {
            if (
              excluded.some(
                (not) =>
                  not.id === r.id &&
                  time(not.lastMessageAt) === time(r.lastMessageAt),
              )
            )
              return false;
            if (
              where.channel?.not !== undefined &&
              r.channel === where.channel.not
            )
              return false;
            if (where.archived !== undefined && r.archived !== where.archived)
              return false;
            if ((r.userMessageCount as number) < where.userMessageCount.gte)
              return false;
            if (!(time(r.lastMessageAt) < time(where.lastMessageAt.lt)))
              return false;
            return (where.OR as Record<string, any>[]).some((branch) =>
              branchMatches(r, branch),
            );
          })
          .sort((a, b) => time(b.lastMessageAt) - time(a.lastMessageAt))
          .slice(0, take);
      },
    ),
    update: jest.fn(
      async ({ where, data }: { where: { id: string }; data: Row }) => {
        const row = sessions.find((s) => s.id === where.id);
        if (!row) throw new Error('No ChatSession found');
        return Object.assign(row, data);
      },
    ),
  };

  const gw = new ChatGateway(
    { chatSession } as unknown as ConstructorParameters<typeof ChatGateway>[0],
    new ChatMapper(),
  );
  return { gw, chatSession };
}

describe('ChatGateway, the summary batch', () => {
  const NOW = new Date('2026-11-27T12:00:00Z');
  const HOUR = 60 * 60 * 1000;
  const DAY = 24 * HOUR;
  const GATE = {
    cooldownMs: HOUR,
    minUserMessages: 3,
    limit: 25,
    resummarizeWindowMs: 180 * DAY,
  };
  const ago = (ms: number) => new Date(NOW.getTime() - ms);

  /** A conversation the batch takes: quiet for two hours, never summarised. */
  const chat = (id: string, over: Row = {}): Row => ({
    id,
    agentId: 'agent-1',
    channel: 'bridle',
    externalUserId: 'user-1',
    sessionKey: `bridle:${id}`,
    title: null,
    preview: 'hi',
    lastRole: 'assistant',
    lastMessageAt: ago(2 * HOUR),
    messageCount: 8,
    userMessageCount: 4,
    lastIndexedEventId: null,
    lastIndexedSize: 0,
    summary: null,
    summaryAt: null,
    insights: null,
    outcome: null,
    question: null,
    topicIds: [],
    insightVersion: 0,
    archived: false,
    activityRebuiltAt: null,
    createdAt: new Date(0),
    updatedAt: new Date(0),
    ...over,
  });

  /** One summarised by the prompt of `version`, an hour after its last message. */
  const summarised = (id: string, version: number, over: Row = {}): Row => {
    const row = chat(id, {
      insightVersion: version,
      summary: 'a summary',
      ...over,
    });
    row.summaryAt = new Date((row.lastMessageAt as Date).getTime() + HOUR);
    return row;
  };

  const eligible = async (sessions: Row[]) =>
    (await makeInsightStub(sessions).gw.findEligibleForInsight(GATE)).map(
      (s) => s.id,
    );

  const NOTHING_SAID = {
    summary: 'Small talk.',
    question: null,
    outcome: 'unknown' as const,
    topicIds: [],
    insights: {
      topics: [],
      sentiment: 'neutral' as const,
      resolved: false,
      language: 'en',
    },
  };

  beforeEach(() => {
    jest.useFakeTimers().setSystemTime(NOW);
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  it('takes a conversation that was never summarised, once it has been quiet for the cooldown', async () => {
    expect(
      await eligible([
        chat('quiet'),
        chat('still-going', { lastMessageAt: ago(HOUR - 1000) }),
        chat('too-short', { userMessageCount: 2 }),
        chat('heartbeat', { channel: 'internal' }),
      ]),
    ).toEqual(['quiet']);
  });

  // A conversation closed with New chat before its hour of quiet had passed
  // was archived first and never summarised (research R7).
  it('takes an archived conversation, once', async () => {
    const sessions = [chat('closed', { archived: true })];
    const { gw } = makeInsightStub(sessions);

    expect((await gw.findEligibleForInsight(GATE)).map((s) => s.id)).toEqual([
      'closed',
    ]);

    await gw.saveInsights('closed', NOTHING_SAID);

    // Nothing is said in an archived conversation again, so nothing makes
    // it due a second time.
    expect(await gw.findEligibleForInsight(GATE)).toEqual([]);
  });

  it('takes a conversation again when something was said after its summary', async () => {
    const continued = summarised('continued', 2);
    continued.summaryAt = ago(5 * HOUR);
    expect(await eligible([continued, summarised('settled', 2)])).toEqual([
      'continued',
    ]);
  });

  it('takes a version 1 summary again when the conversation was active in the last 180 days, and not an older one', async () => {
    expect(
      await eligible([
        summarised('recent', 1, { lastMessageAt: ago(3 * DAY) }),
        summarised('at-the-edge', 1, { lastMessageAt: ago(180 * DAY) }),
        summarised('too-old', 1, { lastMessageAt: ago(180 * DAY + 1000) }),
        summarised('already-current', 2, { lastMessageAt: ago(3 * DAY) }),
      ]),
    ).toEqual(['recent', 'at-the-edge']);
  });

  // A summary the previous release wrote after the migration ran and before
  // it was replaced: it has a time and no version. It is an old summary.
  it('takes a summary with no version as an old one', async () => {
    expect(
      await eligible([
        summarised('unversioned', 0, { lastMessageAt: ago(3 * DAY) }),
      ]),
    ).toEqual(['unversioned']);
  });

  it('takes an archived version 1 summary of the last 180 days too', async () => {
    expect(
      await eligible([
        summarised('closed-v1', 1, {
          archived: true,
          lastMessageAt: ago(3 * DAY),
        }),
      ]),
    ).toEqual(['closed-v1']);
  });

  it('takes the newest first, new conversations and old summaries together, up to the cap', async () => {
    const sessions = [
      summarised('v1-older', 1, { lastMessageAt: ago(9 * DAY) }),
      chat('new-newest', { lastMessageAt: ago(2 * HOUR) }),
      summarised('v1-newer', 1, { lastMessageAt: ago(1 * DAY) }),
      chat('new-oldest', { lastMessageAt: ago(400 * DAY) }),
    ];
    const { gw } = makeInsightStub(sessions);

    expect(
      (await gw.findEligibleForInsight({ ...GATE, limit: 3 })).map((s) => s.id),
    ).toEqual(['new-newest', 'v1-newer', 'v1-older']);
  });

  /**
   * The conversations the batch has set aside (CLEAN-270, review): ones it
   * could make no summary of, which are eligible still as far as these rows
   * say. Past a number of them the batch no longer reads them in order to
   * skip them, and names them here instead.
   */
  describe('with conversations to leave out', () => {
    const sessions = () => [
      chat('aside', { lastMessageAt: ago(3 * HOUR) }),
      chat('other', { lastMessageAt: ago(4 * HOUR) }),
    ];

    it('leaves out a conversation it is told to, as it stood then', async () => {
      const { gw } = makeInsightStub(sessions());

      expect(
        (
          await gw.findEligibleForInsight({
            ...GATE,
            exclude: [{ id: 'aside', lastMessageAt: ago(3 * HOUR) }],
          })
        ).map((s) => s.id),
      ).toEqual(['other']);
    });

    // By the id alone it would stay left out after the person wrote again,
    // which is the moment it is to be tried again.
    it('takes it once something new was said in it', async () => {
      const { gw } = makeInsightStub(sessions());

      expect(
        (
          await gw.findEligibleForInsight({
            ...GATE,
            // Set aside when its last message was a day older.
            exclude: [{ id: 'aside', lastMessageAt: ago(27 * HOUR) }],
          })
        ).map((s) => s.id),
      ).toEqual(['aside', 'other']);
    });

    it('does not count the ones left out against the cap', async () => {
      const { gw } = makeInsightStub(sessions());

      expect(
        (
          await gw.findEligibleForInsight({
            ...GATE,
            limit: 1,
            exclude: [{ id: 'aside', lastMessageAt: ago(3 * HOUR) }],
          })
        ).map((s) => s.id),
      ).toEqual(['other']);
    });

    it('adds no condition when there is nobody to leave out', async () => {
      const { gw, chatSession } = makeInsightStub(sessions());

      await gw.findEligibleForInsight(GATE);
      await gw.findEligibleForInsight({ ...GATE, exclude: [] });

      for (const [args] of chatSession.findMany.mock.calls) {
        expect(args.where).not.toHaveProperty('NOT');
      }
    });
  });

  it('writes the summary with its outcome, question and topics, as version 2', async () => {
    const sessions = [summarised('c1', 1, { outcome: 'open' })];
    const { gw, chatSession } = makeInsightStub(sessions);

    await gw.saveInsights('c1', {
      summary: 'Asked about a refund and got it.',
      question: 'Как вернуть деньги?',
      outcome: 'resolved',
      topicIds: ['topic-refunds', 'topic-billing'],
      insights: {
        topics: ['Refunds', 'Billing'],
        sentiment: 'positive',
        resolved: true,
        language: 'ru',
      },
    });

    expect(chatSession.update).toHaveBeenCalledWith({
      where: { id: 'c1' },
      data: {
        summary: 'Asked about a refund and got it.',
        question: 'Как вернуть деньги?',
        outcome: 'resolved',
        topicIds: ['topic-refunds', 'topic-billing'],
        insightVersion: 2,
        insights: {
          topics: ['Refunds', 'Billing'],
          sentiment: 'positive',
          resolved: true,
          language: 'ru',
        },
        summaryAt: NOW,
      },
    });
    // And it is read back as the conversation's own fields.
    expect(new ChatMapper().toEntity(sessions[0] as never)).toMatchObject({
      outcome: 'resolved',
      question: 'Как вернуть деньги?',
      topicIds: ['topic-refunds', 'topic-billing'],
      insightVersion: 2,
    });
  });

  it('writes "no question" and "no topic" as such, over what an earlier summary said', async () => {
    const sessions = [
      summarised('c1', 2, {
        question: 'An old question?',
        topicIds: ['topic-billing'],
        outcome: 'open',
      }),
    ];
    const { gw } = makeInsightStub(sessions);

    await gw.saveInsights('c1', NOTHING_SAID);

    expect(sessions[0]).toMatchObject({
      question: null,
      topicIds: [],
      outcome: 'unknown',
    });
  });
});

describe('ChatGateway: what a person has seen (CLEAN-285)', () => {
  function build(rows: Record<string, unknown>[] = [], updated = 1) {
    const updateMany = jest.fn().mockResolvedValue({ count: updated });
    const findMany = jest.fn().mockResolvedValue(rows);
    const prisma = { chatSession: { updateMany, findMany } };
    const gateway = new ChatGateway(prisma as never, {} as never);
    return { gateway, updateMany, findMany };
  }

  it("marks only the caller's own current conversation, and only forward", async () => {
    const { gateway, updateMany } = build();
    const at = new Date('2026-11-30T10:00:00Z');

    expect(await gateway.markSeen('agent-1', 'user-1', at)).toBe(true);

    const { where, data } = updateMany.mock.calls[0][0];
    expect(where).toMatchObject({
      agentId: 'agent-1',
      channel: 'bridle',
      externalUserId: 'user-1',
      archived: false,
    });
    expect(where.OR).toEqual([
      { lastSeenAt: null },
      { lastSeenAt: { lt: at } },
    ]);
    expect(data).toEqual({ lastSeenAt: at });
  });

  it('says so when a mark moved, and stays silent when none did', async () => {
    const moved = build([], 1);
    const seen: unknown[] = [];
    moved.gateway.chatChanges$.subscribe((change) => seen.push(change));
    await moved.gateway.markSeen('agent-1', 'user-1', new Date());
    expect(seen).toEqual([{ agentId: 'agent-1', externalUserId: 'user-1' }]);

    const still = build([], 0);
    const quiet: unknown[] = [];
    still.gateway.chatChanges$.subscribe((change) => quiet.push(change));
    expect(await still.gateway.markSeen('agent-1', 'user-1', new Date())).toBe(
      false,
    );
    expect(quiet).toEqual([]);
  });

  it('lists the conversations whose last message is later than the mark, or never seen', async () => {
    const t = (iso: string) => new Date(iso);
    const { gateway, findMany } = build([
      {
        agentId: 'seen',
        lastRole: 'assistant',
        lastMessageAt: t('2026-11-30T10:00:00Z'),
        lastSeenAt: t('2026-11-30T10:05:00Z'),
      },
      {
        agentId: 'unseen',
        lastRole: 'assistant',
        lastMessageAt: t('2026-11-30T10:10:00Z'),
        lastSeenAt: t('2026-11-30T10:05:00Z'),
      },
      {
        agentId: 'never',
        lastRole: 'user',
        lastMessageAt: t('2026-11-30T09:00:00Z'),
        lastSeenAt: null,
      },
    ]);

    const unseen = await gateway.unseenFor('user-1', [
      'seen',
      'unseen',
      'never',
    ]);

    expect(unseen.map((row) => row.agentId)).toEqual(['unseen', 'never']);
    expect(findMany.mock.calls[0][0].where).toMatchObject({
      channel: 'bridle',
      externalUserId: 'user-1',
      archived: false,
      agentId: { in: ['seen', 'unseen', 'never'] },
    });
  });
});

describe('ChatGateway: the conversation under a name (RANCH-79)', () => {
  function build(
    found: {
      id: string;
      archived: boolean;
      createdAt: Date;
      lastMessageAt: Date;
    } | null,
  ) {
    const findFirst = jest.fn().mockResolvedValue(found);
    const gateway = new ChatGateway(
      { chatSession: { findFirst } } as never,
      {} as never,
    );
    return { gateway, findFirst };
  }

  it('asks for the conversation of this agent under this bridle client id, the open one first, and reads nothing that was said', async () => {
    const times = {
      id: 'c1',
      archived: false,
      createdAt: new Date('2026-11-02T09:00:00.000Z'),
      lastMessageAt: new Date('2026-12-19T16:30:00.000Z'),
    };
    const { gateway, findFirst } = build(times);

    expect(
      await gateway.bridleConversationNamed('agent-1', 'share-abc'),
    ).toEqual(times);

    expect(findFirst).toHaveBeenCalledWith({
      // No `archived` in the filter: a conversation closed with New chat
      // keeps the client id, and its name is still a name.
      where: {
        agentId: 'agent-1',
        channel: 'bridle',
        externalUserId: 'share-abc',
      },
      orderBy: { archived: 'asc' },
      select: {
        id: true,
        archived: true,
        createdAt: true,
        lastMessageAt: true,
      },
    });
  });

  it('answers nothing when the index has none', async () => {
    const { gateway } = build(null);

    expect(
      await gateway.bridleConversationNamed('agent-1', 'share-abc'),
    ).toBeNull();
  });
});
