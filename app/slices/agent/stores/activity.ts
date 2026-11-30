import { io, type Socket } from 'socket.io-client';
import { ActivityService as ActivityApi, ChatsService as ChatsApi } from '#api';
import {
  FEED_LOST_MS,
  fromSnapshot,
  trimSlash,
  withFrame,
  withoutTurns,
  type ActivityMap,
  type IActivityWire,
} from '#agent/utils/activityFeed';

/**
 * What every agent is doing in the signed-in person's own conversation with
 * it (CLEAN-285): the server's feed, held once, by agent id.
 *
 * A snapshot replaces the picture, a frame patches one agent, and nothing
 * else keeps a copy (docs/state.md): the list reads it through
 * `useAgentIndicator`, which also knows when the open conversation knows
 * better. The picture is only as good as the connection: with the feed gone
 * for ten seconds, running turns are dropped from it.
 *
 * One socket for the page, however many views ask for it, on the namespace
 * next to the chat's, so a browser carries both over one connection.
 */
export const useActivityStore = defineStore('activity', () => {
  const byAgent = ref<ActivityMap>({});
  const connection = ref<'idle' | 'connecting' | 'live' | 'lost'>('idle');

  let socket: Socket | null = null;
  let users = 0;
  let lostTimer: ReturnType<typeof setTimeout> | null = null;
  // Bumped by an account change: an answer that was on its way for the
  // account before is dropped when it lands.
  let generation = 0;

  const forAgent = (agentId: string) => byAgent.value[agentId] ?? null;

  async function loadSnapshot() {
    const asked = generation;
    const res = await ActivityApi.getMyActivity();
    if (asked !== generation || res.error || !res.data) return;
    // The API wraps answers in an envelope; the generated type names the body.
    const body = res.data as unknown as {
      data?: { agents?: IActivityWire[] };
      agents?: IActivityWire[];
    };
    byAgent.value = fromSnapshot(body.data?.agents ?? body.agents ?? []);
  }

  function clearLost() {
    if (lostTimer) clearTimeout(lostTimer);
    lostTimer = null;
  }

  function open() {
    if (socket || !import.meta.client) return;
    const auth = useAuthStore();
    const apiUrl = trimSlash(String(useRuntimeConfig().public.apiUrl ?? ''));
    connection.value = 'connecting';
    const next = io(`${apiUrl}/ws/me`, {
      transports: ['websocket'],
      reconnection: true,
      reconnectionDelay: 2000,
      auth: (cb) => cb({ token: auth.accessToken ?? '' }),
    });
    socket = next;
    next.on('connect', () => {
      clearLost();
      connection.value = 'live';
      // The server keeps no queue for a feed that was away: the snapshot is
      // how a console catches up, on the first connect and on every other.
      void loadSnapshot();
    });
    next.on('activity', (wire: IActivityWire) => {
      if (!wire || typeof wire.agentId !== 'string') return;
      byAgent.value = withFrame(byAgent.value, wire);
    });
    next.on('resync', () => void loadSnapshot());
    next.on('disconnect', () => {
      connection.value = 'lost';
      clearLost();
      lostTimer = setTimeout(() => {
        byAgent.value = withoutTurns(byAgent.value);
      }, FEED_LOST_MS);
    });
  }

  function close() {
    clearLost();
    socket?.removeAllListeners();
    socket?.disconnect();
    socket = null;
    connection.value = 'idle';
  }

  /** A view needs the feed. Balanced by `leave`. */
  function join() {
    users += 1;
    open();
  }

  function leave() {
    users = Math.max(0, users - 1);
    if (users === 0) close();
  }

  /**
   * The person has this agent's chat on screen: the server moves the
   * conversation's last-seen mark, and an unseen reply is no longer news,
   * here at once and on their other devices by the feed.
   */
  async function markSeen(agentId: string) {
    const known = byAgent.value[agentId];
    if (known && (known.kind === 'new_reply' || known.kind === 'unfinished')) {
      byAgent.value = withFrame(byAgent.value, { agentId, kind: null, since: null });
    }
    await ChatsApi.markMyChatSeen({ body: { agentId } });
  }

  /** The ONE way this store is emptied for an account change (docs/state.md). */
  function resetForAccount() {
    generation += 1;
    const wanted = users > 0;
    close();
    byAgent.value = {};
    // The views that asked for the feed are still mounted: it comes back for
    // whoever is signed in by then, and for nobody when nobody is.
    if (wanted && useAuthStore().user) open();
  }

  return { byAgent, connection, forAgent, join, leave, markSeen, resetForAccount };
});
