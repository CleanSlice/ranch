import { Subject } from 'rxjs';
import { ActivityWsHandler } from './activityWs.handler';

/**
 * The personal feed's socket (CLEAN-285, RANCH-3). Who is let in, and who is
 * sent what: nobody gets a frame about a conversation that is not theirs,
 * and a question between agents reaches only the people `exchangeView.ts`
 * allows.
 */
describe('ActivityWsHandler', () => {
  type Frame = { event: string; data: Record<string, unknown> };

  function build(
    options: {
      /** Agents each account does not reach. */
      hidden?: Record<string, string[]>;
      /** Agents each account manages. */
      managed?: Record<string, string[]>;
      /** Accounts that are gone or disabled (RANCH-8). */
      dead?: string[];
      /** Sessions that end while their handshake is being checked (RANCH-79). */
      endDuringHandshake?: string[];
    } = {},
  ) {
    let sessionsEnded: ((sessionIds: readonly string[]) => void) | undefined;
    const over = new Set<string>();
    const changes = new Subject<Record<string, unknown>>();
    const exchanges = new Subject<Record<string, unknown>>();
    const activity = {
      changes$: changes.asObservable(),
      exchanges$: exchanges.asObservable(),
    };
    const jwt = {
      verify: jest.fn((token: string) => {
        if (token === 'bad') throw new Error('bad token');
        return JSON.parse(token) as Record<string, unknown>;
      }),
    };
    const reach = {
      admits: jest.fn(
        async (session: { userId: string }, agentId: string) =>
          !(options.hidden?.[session.userId] ?? []).includes(agentId),
      ),
      manages: jest.fn(async (session: { userId: string }, agentId: string) =>
        (options.managed?.[session.userId] ?? []).includes(agentId),
      ),
      // RANCH-8: whether the account behind the session is there and enabled.
      live: jest.fn(async (session: { userId: string; sid: string }) => {
        // Live when asked; the sign-out lands during this very wait.
        if ((options.endDuringHandshake ?? []).includes(session.sid)) {
          over.add(session.sid);
        }
        return !(options.dead ?? []).includes(session.userId);
      }),
      // RANCH-79: what memory knows at this instant, nothing awaited.
      knownEnded: (session: { sid: string }) => over.has(session.sid),
      onRemoved: jest.fn(() => () => undefined),
      // RANCH-79: told which console sessions have just ended.
      onSessionsEnded: jest.fn(
        (listener: (sessionIds: readonly string[]) => void) => {
          sessionsEnded = listener;
          return () => undefined;
        },
      ),
    };
    const handler = new ActivityWsHandler(
      activity as never,
      jwt as never,
      reach as never,
    );
    handler.onModuleInit();

    let seq = 0;
    const connect = async (payload: Record<string, unknown> | 'bad' | null) => {
      const frames: Frame[] = [];
      const socket = {
        id: `s${(seq += 1)}`,
        handshake: {
          auth: {
            token:
              payload === null
                ? undefined
                : payload === 'bad'
                  ? 'bad'
                  : JSON.stringify(payload),
          },
        },
        data: undefined as unknown,
        disconnected: false,
        on: jest.fn(),
        emit: (event: string, data: Record<string, unknown>) => {
          frames.push({ event, data });
        },
        disconnect: jest.fn(function (this: { disconnected: boolean }) {
          this.disconnected = true;
        }),
      };
      await handler.handleConnection(socket as never);
      return { socket, frames };
    };
    const settle = async () => {
      for (let i = 0; i < 12; i++) await Promise.resolve();
    };
    const endSessions = (...sessionIds: string[]) =>
      sessionsEnded?.(sessionIds);
    return {
      handler,
      changes,
      exchanges,
      connect,
      settle,
      reach,
      endSessions,
    };
  }

  const person = (userId: string, role = 'User') => ({
    sub: userId,
    sid: `sid-${userId}`,
    roles: [role],
  });

  const open = {
    id: 'd1',
    from: 'front',
    to: 'back',
    clientId: 'user-u1',
    masked: false,
    status: 'open',
  };

  describe('the handshake', () => {
    it('drops a socket with no token, a bad one, or a token that is not a console session', async () => {
      const { connect } = build();
      expect((await connect(null)).socket.disconnect).toHaveBeenCalled();
      expect((await connect('bad')).socket.disconnect).toHaveBeenCalled();
      expect(
        (await connect({ sub: 'u1', sid: 's', typ: 'acting' })).socket
          .disconnect,
      ).toHaveBeenCalled();
      expect(
        (await connect({ sub: 'agent:a1' })).socket.disconnect,
      ).toHaveBeenCalled();
    });

    it('drops the session of an account that is gone or disabled (RANCH-8)', async () => {
      const { connect } = build({ dead: ['u1'] });
      const gone = await connect(person('u1'));
      expect(gone.socket.disconnect).toHaveBeenCalled();
      expect(gone.socket.data).toBeUndefined();
    });

    it('keeps a person own console session', async () => {
      const { connect } = build();
      expect(
        (await connect(person('u1'))).socket.disconnect,
      ).not.toHaveBeenCalled();
    });
  });

  // RANCH-79 (A7). The handshake of an ended session is refused by
  // `ConsoleReachService.live`, which knows ended sessions (its own spec);
  // what is this handler's is the feed that is already open.
  describe('a console session that was ended (RANCH-79)', () => {
    it('loses its feed at once; the person other session and other people keep theirs', async () => {
      const { connect, endSessions } = build();
      const old = await connect({ sub: 'u1', sid: 'sid-old', roles: ['User'] });
      const kept = await connect({
        sub: 'u1',
        sid: 'sid-kept',
        roles: ['User'],
      });
      const other = await connect(person('u2'));

      endSessions('sid-old');

      expect(old.socket.disconnect).toHaveBeenCalledWith(true);
      expect(kept.socket.disconnect).not.toHaveBeenCalled();
      expect(other.socket.disconnect).not.toHaveBeenCalled();
    });

    // The handshake asks, then waits for the account to be read. A session
    // that ends in that wait passed the question, and is not yet among the
    // open feeds for the pass above to close.
    it('opens no feed when the session ends while its handshake is being checked', async () => {
      const { connect, changes, settle } = build({
        endDuringHandshake: ['sid-u1'],
      });

      const mine = await connect(person('u1'));
      changes.next({
        clientId: 'user-u1',
        agentId: 'front',
        activity: { kind: 'writing', since: 1 },
      });
      await settle();

      expect(mine.socket.disconnect).toHaveBeenCalledWith(true);
      expect(mine.socket.data).toBeUndefined();
      expect(mine.frames).toEqual([]);
    });
  });

  describe('activity frames', () => {
    it('go to the sockets of that identity only', async () => {
      const { connect, changes, settle } = build();
      const mine = await connect(person('u1'));
      const theirs = await connect(person('u2'));
      const clientId = (mine.socket.data as { clientId: string }).clientId;

      changes.next({
        clientId,
        agentId: 'front',
        activity: {
          kind: 'writing',
          since: Date.parse('2026-11-30T10:00:00Z'),
        },
      });
      await settle();

      expect(mine.frames).toEqual([
        {
          event: 'activity',
          data: {
            agentId: 'front',
            kind: 'writing',
            since: '2026-11-30T10:00:00.000Z',
          },
        },
      ]);
      expect(theirs.frames).toEqual([]);
    });

    it('are not sent for an agent the person no longer reaches', async () => {
      const { connect, changes, settle } = build({ hidden: { u1: ['front'] } });
      const mine = await connect(person('u1'));
      const clientId = (mine.socket.data as { clientId: string }).clientId;
      changes.next({
        clientId,
        agentId: 'front',
        activity: { kind: 'writing', since: 1 },
      });
      await settle();
      expect(mine.frames).toEqual([]);
    });
  });

  describe('a question between agents', () => {
    it('reaches the conversation own person, with the asked agent', async () => {
      const { connect, exchanges, settle } = build();
      const mine = await connect(person('u1'));
      const clientId = (mine.socket.data as { clientId: string }).clientId;

      exchanges.next({ ...open, clientId });
      await settle();

      expect(mine.frames).toEqual([
        {
          event: 'exchange',
          data: {
            id: 'd1',
            from: 'front',
            to: 'back',
            status: 'open',
            own: true,
          },
        },
      ]);
    });

    it('does not name an asked agent that person does not reach', async () => {
      const { connect, exchanges, settle } = build({
        hidden: { u1: ['back'] },
      });
      const mine = await connect(person('u1'));
      const clientId = (mine.socket.data as { clientId: string }).clientId;
      exchanges.next({ ...open, clientId });
      await settle();
      expect(mine.frames[0].data).toEqual({
        id: 'd1',
        from: 'front',
        to: null,
        status: 'open',
        own: true,
      });
    });

    it('tells another User nothing, even one who manages both agents', async () => {
      const { connect, exchanges, settle } = build({
        managed: { u2: ['front', 'back'] },
      });
      const mine = await connect(person('u1'));
      const other = await connect(person('u2'));
      const clientId = (mine.socket.data as { clientId: string }).clientId;
      exchanges.next({ ...open, clientId });
      await settle();
      expect(other.frames).toEqual([]);
    });

    it('tells an Admin who manages both agents the fact only', async () => {
      const { connect, exchanges, settle } = build({
        managed: { adm: ['front', 'back'] },
      });
      const mine = await connect(person('u1'));
      const admin = await connect(person('adm', 'Admin'));
      const clientId = (mine.socket.data as { clientId: string }).clientId;
      exchanges.next({ ...open, clientId });
      await settle();
      expect(admin.frames).toEqual([
        {
          event: 'exchange',
          data: {
            id: 'd1',
            from: 'front',
            to: 'back',
            status: 'open',
            own: false,
          },
        },
      ]);
    });

    it('tells an Admin who manages only one of them nothing', async () => {
      const { connect, exchanges, settle } = build({
        managed: { adm: ['front'] },
      });
      const mine = await connect(person('u1'));
      const admin = await connect(person('adm', 'Admin'));
      const clientId = (mine.socket.data as { clientId: string }).clientId;
      exchanges.next({ ...open, clientId });
      await settle();
      expect(admin.frames).toEqual([]);
    });

    it('says how it ended to the same people', async () => {
      const { connect, exchanges, settle } = build();
      const mine = await connect(person('u1'));
      const clientId = (mine.socket.data as { clientId: string }).clientId;
      exchanges.next({ ...open, clientId });
      exchanges.next({ ...open, clientId, status: 'refused' });
      await settle();
      expect(mine.frames.map((f) => f.data.status)).toEqual([
        'open',
        'refused',
      ]);
    });
  });
});
