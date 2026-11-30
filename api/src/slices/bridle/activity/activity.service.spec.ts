import { Subject } from 'rxjs';
import { ActivityService, COALESCE_MS, IActivityChange } from './activity.service';

/**
 * The state of every agent for one person (CLEAN-285). What matters most
 * here is what does NOT happen: nobody learns of a conversation that is not
 * theirs, and a busy agent does not turn into a stream of frames.
 */
describe('ActivityService', () => {
  const t = (iso: string) => new Date(iso);

  function build() {
    const turnChanges = new Subject<Record<string, unknown>>();
    const chatChanges = new Subject<{ agentId: string; externalUserId: string }>();
    const turns: Record<string, { agentId: string; phase: string; since: number }[]> = {};
    const unseen: Record<string, { agentId: string; lastRole: string | null; lastMessageAt: Date }[]> = {};
    const exchangeChanges = new Subject<Record<string, unknown>>();
    const hub = {
      exchangeChanges$: exchangeChanges.asObservable(),
      turnChanges$: turnChanges.asObservable(),
      openTurnsOf: jest.fn((clientId: string) => turns[clientId] ?? []),
      turnOf: jest.fn(
        (agentId: string, clientId: string) =>
          (turns[clientId] ?? []).find((turn) => turn.agentId === agentId) ?? null,
      ),
      hasOpenTurns: jest.fn(() => Object.values(turns).some((list) => list.length > 0)),
      expireSilentTurns: jest.fn(() => []),
    };
    const chats = {
      chatChanges$: chatChanges.asObservable(),
      unseenFor: jest.fn(async (clientId: string, agentIds?: readonly string[]) =>
        (unseen[clientId] ?? []).filter((row) => !agentIds || agentIds.includes(row.agentId)),
      ),
    };
    const service = new ActivityService(hub as never, chats as never);
    const said: IActivityChange[] = [];
    service.changes$.subscribe((change) => said.push(change));
    service.onModuleInit();
    const exchanged: Record<string, unknown>[] = [];
    service.exchanges$.subscribe((exchange) => exchanged.push(exchange));
    return {
      service,
      hub,
      chats,
      turns,
      unseen,
      turnChanges,
      chatChanges,
      exchangeChanges,
      exchanged,
      said,
    };
  }

  const everything = () => true;

  describe('the snapshot', () => {
    it('is empty for an idle fleet', async () => {
      const { service } = build();
      expect(await service.snapshot('user-1', everything)).toEqual([]);
    });

    it('lists working agents and unseen replies of the caller, and nothing else', async () => {
      const { service, turns, unseen } = build();
      turns['user-1'] = [{ agentId: 'a1', phase: 'writing', since: 100 }];
      unseen['user-1'] = [
        { agentId: 'a2', lastRole: 'assistant', lastMessageAt: t('2026-11-30T10:00:00Z') },
      ];
      // Another person, busy with the same agents.
      turns['user-2'] = [{ agentId: 'a2', phase: 'analysing', since: 200 }];
      unseen['user-2'] = [
        { agentId: 'a1', lastRole: 'assistant', lastMessageAt: t('2026-11-30T09:00:00Z') },
      ];

      const mine = await service.snapshot('user-1', everything);

      expect(mine.map((a) => [a.agentId, a.kind])).toEqual([
        ['a1', 'writing'],
        ['a2', 'new_reply'],
      ]);
    });

    it('leaves out an agent the caller does not reach', async () => {
      const { service, turns } = build();
      turns['user-1'] = [
        { agentId: 'a1', phase: 'writing', since: 100 },
        { agentId: 'a9', phase: 'analysing', since: 100 },
      ];
      const mine = await service.snapshot('user-1', (agentId) => agentId !== 'a9');
      expect(mine.map((a) => a.agentId)).toEqual(['a1']);
    });
  });

  describe('changes', () => {
    beforeEach(() => jest.useFakeTimers());
    afterEach(() => jest.useRealTimers());
    const flush = async () => {
      jest.advanceTimersByTime(COALESCE_MS + 10);
      await Promise.resolve();
      await Promise.resolve();
    };

    it('says the state of that agent for that identity, once the window closes', async () => {
      const { turns, turnChanges, said } = build();
      turns['user-1'] = [{ agentId: 'a1', phase: 'analysing', since: 100 }];
      turnChanges.next({ agentId: 'a1', clientId: 'user-1', phase: 'analysing', since: 100 });
      expect(said).toEqual([]);

      await flush();

      expect(said).toEqual([
        { clientId: 'user-1', agentId: 'a1', activity: { agentId: 'a1', kind: 'analysing', since: 100 } },
      ]);
    });

    it('an agent that flips between steps and text is one frame, with the last state', async () => {
      const { turns, turnChanges, said } = build();
      turns['user-1'] = [{ agentId: 'a1', phase: 'analysing', since: 100 }];
      for (let i = 0; i < 12; i++) {
        turns['user-1'][0].phase = i % 2 ? 'writing' : 'analysing';
        turnChanges.next({ agentId: 'a1', clientId: 'user-1', phase: turns['user-1'][0].phase, since: 100 });
      }
      await flush();
      expect(said).toHaveLength(1);
      expect(said[0].activity?.kind).toBe('writing');
    });

    it('the end of a turn clears it, or leaves the reply nobody has seen', async () => {
      const { turns, unseen, turnChanges, chatChanges, said } = build();
      turns['user-1'] = [];
      turnChanges.next({ agentId: 'a1', clientId: 'user-1', phase: null, since: null });
      await flush();
      expect(said[0]).toEqual({ clientId: 'user-1', agentId: 'a1', activity: null });

      unseen['user-1'] = [
        { agentId: 'a1', lastRole: 'assistant', lastMessageAt: t('2026-11-30T10:00:00Z') },
      ];
      chatChanges.next({ agentId: 'a1', externalUserId: 'user-1' });
      await flush();
      expect(said[1].activity?.kind).toBe('new_reply');
    });

    it('checks for silence only while a turn is open', async () => {
      const { hub, turns, turnChanges, service } = build();
      jest.advanceTimersByTime(30_000);
      expect(hub.expireSilentTurns).not.toHaveBeenCalled();

      turns['user-1'] = [{ agentId: 'a1', phase: 'waiting', since: 100 }];
      turnChanges.next({ agentId: 'a1', clientId: 'user-1', phase: 'waiting', since: 100 });
      jest.advanceTimersByTime(11_000);
      expect(hub.expireSilentTurns).toHaveBeenCalledTimes(2);

      turns['user-1'] = [];
      jest.advanceTimersByTime(5_000);
      const calls = hub.expireSilentTurns.mock.calls.length;
      jest.advanceTimersByTime(60_000);
      expect(hub.expireSilentTurns.mock.calls.length).toBe(calls);
      service.onModuleDestroy();
    });
  });

  describe('questions between agents', () => {
    beforeEach(() => jest.useFakeTimers());
    afterEach(() => jest.useRealTimers());
    const flush = async () => {
      jest.advanceTimersByTime(COALESCE_MS + 10);
      await Promise.resolve();
      await Promise.resolve();
    };
    const open = {
      id: 'd1',
      from: 'a1',
      to: 'a2',
      clientId: 'user-1',
      masked: false,
      status: 'open',
      lastsMs: 180_000,
    };
    const owner = {
      clientId: 'user-1',
      seesLinks: false,
      reaches: () => true,
      manages: () => false,
    };

    it('the asking agent reads asking while its question is open, and its phase after', async () => {
      const { turns, exchangeChanges, said } = build();
      turns['user-1'] = [{ agentId: 'a1', phase: 'analysing', since: 100 }];

      exchangeChanges.next(open);
      await flush();
      expect(said[0].activity?.kind).toBe('asking');

      exchangeChanges.next({ ...open, status: 'answered' });
      await flush();
      expect(said[1].activity?.kind).toBe('analysing');
    });

    it('is in the snapshot of the conversation own person, and of nobody else', async () => {
      const { service, turns, exchangeChanges } = build();
      turns['user-1'] = [{ agentId: 'a1', phase: 'analysing', since: 100 }];
      turns['user-2'] = [{ agentId: 'a1', phase: 'analysing', since: 100 }];
      exchangeChanges.next(open);

      expect(await service.exchangesFor(owner)).toEqual([
        { id: 'd1', from: 'a1', to: 'a2', status: 'open', own: true },
      ]);
      expect(await service.exchangesFor({ ...owner, clientId: 'user-2' })).toEqual([]);
      // The other person, in their own conversation with the same agent, is
      // not told it is asking anybody.
      const theirs = await service.snapshot('user-2', () => true);
      expect(theirs.map((a) => a.kind)).toEqual(['analysing']);
      const mine = await service.snapshot('user-1', () => true);
      expect(mine.map((a) => a.kind)).toEqual(['asking']);
    });

    it('a closed question is no longer in the snapshot', async () => {
      const { service, exchangeChanges, exchanged } = build();
      exchangeChanges.next(open);
      exchangeChanges.next({ ...open, status: 'failed' });
      expect(await service.exchangesFor(owner)).toEqual([]);
      expect(exchanged.map((e) => e.status)).toEqual(['open', 'failed']);
    });

    it('never outlives the turn it was asked in, and is closed once', async () => {
      const { service, turns, turnChanges, exchangeChanges, exchanged } = build();
      turns['user-1'] = [{ agentId: 'a1', phase: 'analysing', since: 100 }];
      exchangeChanges.next(open);

      turns['user-1'] = [];
      turnChanges.next({ agentId: 'a1', clientId: 'user-1', phase: null, since: null });
      expect(exchanged.map((e) => e.status)).toEqual(['open', 'closed']);
      expect(await service.exchangesFor(owner)).toEqual([]);

      // The delegation finishing afterwards is not said a second time.
      exchangeChanges.next({ ...open, status: 'answered' });
      expect(exchanged).toHaveLength(2);
    });

    it('the end of another conversation turn with the same agent leaves it open', async () => {
      const { service, turnChanges, exchangeChanges } = build();
      exchangeChanges.next(open);
      turnChanges.next({ agentId: 'a1', clientId: 'user-2', phase: null, since: null });
      expect(await service.exchangesFor(owner)).toHaveLength(1);
    });

    it('one nobody closed stops being open when its longest life is over', async () => {
      const { service, exchangeChanges } = build();
      exchangeChanges.next(open);
      jest.advanceTimersByTime(179_000);
      expect(service.openExchanges()).toHaveLength(1);
      jest.advanceTimersByTime(2_000);
      expect(service.openExchanges()).toEqual([]);
    });
  });
});
