import { trackEvent } from '#analytics/composables/useAnalytics';
import { SAY_KEYS } from '#agent/utils/turnEvents';
import {
  askedKey,
  claimNotice,
  feedNotices,
  mayAsk,
  noticeState,
  noticesKey,
  type NoticeClaims,
  type TurnNotices,
} from '#agent/utils/turnNotice';

const CLAIMS_KEY = 'agent:noticeClaims';

/** Hidden, or in plain sight beside the program the person works in (RANCH-115). */
const isAway = () => document.hidden || !document.hasFocus();

const PRESENCE = 'agent:presence';
/** How long the other tabs have to say that the person is in one of them. */
const ANSWER_MS = 300;

function usedElsewhere(): Promise<boolean> {
  return new Promise((resolve) => {
    const channel = new BroadcastChannel(PRESENCE);
    const finish = (used: boolean) => {
      clearTimeout(timer);
      channel.close();
      resolve(used);
    };
    const timer = setTimeout(finish, ANSWER_MS, false);
    channel.onmessage = (e) => {
      if (e.data === 'here') finish(true);
    };
    channel.postMessage('anyone?');
  });
}

// Set in the browser only, by `refresh`; the server always renders "off".
const permission = ref<NotificationPermission | null>('default');
const wanted = ref(false);
/** The account asked on this page, for a browser that keeps nothing. */
let askedHere: string | null = null;

/** Null where a page cannot notify: no API, plain http, or Android, whose API only throws. */
function readPermission(): NotificationPermission | null {
  if (!('Notification' in window) || !window.isSecureContext) return null;
  if (/Android/i.test(navigator.userAgent)) return null;
  return Notification.permission;
}

function readStorage(key: string | null): string | null {
  try {
    return key ? window.localStorage.getItem(key) : null;
  } catch {
    return null;
  }
}

/** The person's switch: whether agents may notify from this browser (RANCH-112). */
export function useNoticeSwitch() {
  const auth = useAuthStore();
  const key = () => noticesKey(auth.user?.id ?? null);
  const asked = () => askedKey(auth.user?.id ?? null);

  function refresh() {
    permission.value = readPermission();
    wanted.value = readStorage(key()) === '1';
  }

  function keep(on: boolean) {
    const storageKey = key();
    try {
      if (storageKey && on) window.localStorage.setItem(storageKey, '1');
      else if (storageKey) window.localStorage.removeItem(storageKey);
    } catch {
      // Storage is blocked: the choice lasts until the page is reloaded.
    }
    wanted.value = on;
  }

  async function turnOn() {
    if (readPermission() === null) return;
    askedHere = asked();
    try {
      if (askedHere) window.localStorage.setItem(askedHere, '1');
    } catch {
      // Storage is blocked: `askedHere` holds until the page is reloaded.
    }
    permission.value = await Notification.requestPermission();
    if (permission.value === 'granted') {
      keep(true);
      trackEvent('notifications_enabled');
    } else if (permission.value === 'denied') {
      trackEvent('notifications_blocked');
    }
  }

  /**
   * After a message was sent: the person is about to wait, so this is when
   * the question makes sense. Called in the click itself, since browsers
   * open the window only from one.
   */
  function askOnce() {
    const account = asked();
    if (!account) return;
    const already = askedHere === account || readStorage(account) !== null;
    if (mayAsk(readPermission(), already)) void turnOn();
  }

  return {
    state: computed(() => noticeState(permission.value, wanted.value)),
    refresh,
    turnOn,
    askOnce,
    turnOff: () => keep(false),
  };
}

/**
 * `tell` shows a moment of an agent's turn as a browser notification while
 * the person is not in this window. It names the agent and the moment, never the answer.
 */
export function useTurnNotices() {
  const { state } = useNoticeSwitch();
  const agentStore = useAgentStore();
  const { t } = useI18n();
  const localePath = useLocalePath();
  const router = useRouter();

  /** True for the one tab that gets to speak of this moment. */
  async function claim(agentId: string, event: TurnNotices): Promise<boolean> {
    const take = () => {
      try {
        const known = JSON.parse(readStorage(CLAIMS_KEY) ?? '{}') as NoticeClaims;
        const next = claimNotice(known, agentId, event, Date.now());
        if (next) window.localStorage.setItem(CLAIMS_KEY, JSON.stringify(next));
        return next !== null;
      } catch {
        return true;
      }
    };
    return navigator.locks ? navigator.locks.request(CLAIMS_KEY, take) : take();
  }

  async function tell(agentId: string, event: TurnNotices) {
    if (state.value !== 'on' || !isAway()) return;
    if ((await usedElsewhere()) || !isAway()) return;
    if (!(await claim(agentId, event))) return;
    const agent = agentStore.byId(agentId) ?? (await agentStore.fetchById(agentId));
    if (!agent || state.value !== 'on') return;
    // `renotify` is in every browser that needs it and not in the DOM types.
    const options: NotificationOptions & { renotify: boolean } = {
      tag: `ranch-agent-${agentId}`,
      renotify: true,
      icon: '/icon-192.png',
    };
    const notice = new Notification(t(SAY_KEYS[event], { name: agent.name }), options);
    notice.onclick = () => {
      window.focus();
      notice.close();
      trackEvent('notification_opened', { reason: event });
      void router.push(localePath(`/agents/${agentId}`));
    };
  }

  return { tell };
}

/**
 * Listens for every agent of the signed-in person, on every page of the
 * console; `app.vue` calls it once. The agent whose chat is open is told by
 * `useTurnEvents`, which also knows of decisions.
 */
export function useFeedNotices() {
  const auth = useAuthStore();
  const activity = useActivityStore();
  const bridle = useBridleStore();
  const { state, refresh } = useNoticeSwitch();
  const { tell } = useTurnNotices();
  if (!import.meta.client) return;

  let presence: BroadcastChannel | null = null;
  onMounted(() => {
    const channel = new BroadcastChannel(PRESENCE);
    channel.onmessage = (e) => {
      if (e.data === 'anyone?' && !isAway()) channel.postMessage('here');
    };
    presence = channel;
    watch(() => auth.user?.id, refresh, { immediate: true });
    // Another tab turned it on or off, or the browser's setting was changed.
    window.addEventListener('storage', refresh);
    window.addEventListener('focus', refresh);
  });
  onBeforeUnmount(() => {
    presence?.close();
    window.removeEventListener('storage', refresh);
    window.removeEventListener('focus', refresh);
  });

  watch(
    () => state.value === 'on' && !!auth.user,
    (on, was) => {
      if (on) activity.join();
      else if (was) activity.leave();
    },
  );

  watch(
    () => [activity.byAgent, activity.caughtUp] as const,
    ([now], [before, knew]) => {
      // The first snapshot is what was already there, not news.
      if (!knew) return;
      for (const { agentId, event } of feedNotices(before, now)) {
        if (!bridle.isOpenHere(agentId)) void tell(agentId, event);
      }
    },
  );
}
