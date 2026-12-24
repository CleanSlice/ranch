import { createServiceGetter } from '#common/composables/createServiceGetter';
import { UserRoleTypes } from '#auth/domain';
import { BridleRoleTypes, BridleAttachmentStates } from '#bridle/domain';
import {
  BINARY_MIME_TYPES,
  IMAGE_MIME_TYPES,
  MAX_ATTACHMENTS_PER_MESSAGE,
  MAX_ATTACHMENT_BYTES,
  MAX_MESSAGE_ATTACHMENT_BYTES,
  TEXT_MIME_TYPES,
  isReadableByAgent,
  resolveMimeType,
} from '#bridle/domain';
import {
  BridleAttachmentKinds,
  BridleChannelStates,
  BridleDeliveryStates,
  BridleThinkingBlockStates,
  BridleThinkingStepStates,
} from '#bridle/domain';
import type {
  BridleLimitWindows,
  BridleService,
  IBridleAgentLimitEvent,
  IBridleAttachment,
  IBridleAttachmentError,
  IBridleChannel,
  IBridleChannelEvents,
  IBridleConversation,
  IBridleLimit,
  IBridleMessage,
  IBridleNotice,
  IBridleRateLimitedAck,
  IBridleReply,
  IBridleSendAck,
  IBridleSourcesFrame,
  IBridleStagedAttachment,
  IBridleThinkingBlock,
  IBridleThinkingEvent,
  IBridleUserMessageEvent,
  IBridleWelcome,
} from '#bridle/domain';
import { nextSeq, numberLegacy } from '#bridle/utils/chatFlow';
import { isViewableType } from '#bridle/utils/viewableTypes';
import {
  INTERIM_TURN,
  foldReplayedInterim,
  interimStep,
  isReplayBlock,
  trailingBlock,
} from '#bridle/utils/interim';
import {
  FAILURE_OFFLINE,
  SLOW_MS,
  nextDelivery,
  type IDeliveryEvent,
} from '#bridle/utils/delivery';
import {
  LIMIT_RECHECK_MS,
  isLimitActive,
  isRateLimitedAck,
  limitFrom,
  limitRemainingMs,
  restoredDraft,
} from '#bridle/utils/limit';
import { missedReplies } from '#bridle/utils/transcriptTail';
import { mergeTranscript } from '#bridle/utils/transcriptMerge';
import {
  newChatBlock as resolveNewChatBlock,
  newChatFailureKey,
  type NewChatBlocks,
} from '#bridle/utils/newChat';
import { proposalMessageId, proposalTs } from '#bridle/utils/proposalMerge';
import {
  conversationKey,
  draftKey,
  queueKey,
  seqKey,
} from '#bridle/utils/storageKeys';
import {
  clampDraft,
  createDraftWriter,
  readDraft,
  type IDraftStorage,
} from '#bridle/utils/composerDraft';
import type { ITurnFacts, ITurnStepFact } from '#bridle/utils/turnPhase';
import { trackEvent } from '#analytics/composables/useAnalytics';
import {
  canTake,
  held as queueHeld,
  move,
  nextToSend,
  parseQueue,
  refresh,
  remove,
  submitOutcome,
  type IQueueState,
  type IQueuedMessage,
} from '#bridle/utils/queue';
import type {
  IBridleProposalSnapshot,
  IBridleProposalUpdate,
} from '#bridle/domain';

// Re-export the domain enums/types so consumers importing them from
// `#bridle/stores/bridle` (Message.vue) keep working. The enums are used as
// runtime values, so they're value re-exports (not `export type`).
export {
  BridleRoleTypes,
  BridleAttachmentKinds,
  BridleAttachmentStates,
  BridleChannelStates,
  BridleDeliveryStates,
  BridleThinkingBlockStates,
  BridleThinkingStepStates,
} from '#bridle/domain';
export type {
  IBridleMessage,
  IBridleReply,
  IBridleAttachment,
  IBridleAttachmentError,
  IBridleNotice,
  IBridleStagedAttachment,
  IBridleConversation,
  IBridleLimit,
  IBridleShareContext,
  IBridleThinkingBlock,
  IBridleThinkingStep,
} from '#bridle/domain';

const getService = createServiceGetter<BridleService>('$bridleService');

/**
 * A cancelled runtime turn never sends `stream_end`/`message` nor the
 * terminal thinking event — without this the shimmer would animate forever.
 * Re-armed by every typing/thinking/stream frame; same budget as the admin.
 */
const THINKING_STALE_MS = 75_000;

/**
 * How long a channel nobody holds stays open (CLEAN-102, research D7). Going
 * from the landing page's hero chat to the agent page unmounts one chat and
 * mounts another for the same conversation; closing at once would drop the
 * socket mid-answer, so the next holder gets a moment to take it over.
 */
const RELEASE_GRACE_MS = 3000;

/** Hub handshake rejections the console can recover from by renewing. */
const RENEWABLE_CODES = new Set(['TOKEN_EXPIRED', 'INVALID_TOKEN']);
/**
 * Hub rejections of a handshake that carried no token at all. For a person
 * who was signed in they mean the session is gone (CLEAN-178): the hub took
 * the console for an anonymous embed and checked the origin, which is never
 * the problem they have. For an anonymous visitor (the landing-page preview
 * of a public agent) they are what they say: the agent is not public, or
 * this origin is not on its list.
 */
const TOKENLESS_CODES = new Set(['MISSING_TOKEN', 'ORIGIN_NOT_ALLOWED']);
/**
 * The hub's answer to a console person whose access lists do not include the
 * agent (CLEAN-231): the same "not found" an agent that does not exist gets.
 */
const AGENT_GONE_CODE = 'AGENT_NOT_FOUND';
/** Hub rejections that mean the share link itself is dead. */
const SHARE_DEAD_CODES = new Set(['SHARE_LINK_INVALID', 'SHARE_VISITOR_INVALID']);

// localStorage persistence for chat conversations — survives page refresh.
// Scoped per conversation key so switching agents doesn't bleed history, and
// so a share-link visitor's chat never lands in the owner's console history
// for the same agent. In the console `key === agentId`, so the storage key
// also carries the signed-in account (CLEAN-231): two people on one browser
// each have their own copy, and with nobody signed in there is none. The
// keys are built in `#bridle/utils/storageKeys`; the functions below take
// the finished storage key, or null when there is nothing to read or write.
// The highest hub `seq` applied to a conversation is kept next to it, under
// a key of its own, so a reload can ask the hub for what arrived meanwhile.

/**
 * How much of a conversation the stored copy keeps: the newest two transcript
 * pages. The server holds the conversation (CLEAN-136); the copy only has to
 * paint the first screen before the load answers and to carry what the server
 * does not have yet. Without a bound, scrolling far back would write the
 * whole history into localStorage on the next message.
 */
const STORED_COPY_MAX = 100;

/**
 * How long a conversation with nothing to show may say "loading" before it
 * says "empty" (CLEAN-260). A hub that is not there answers nothing, and a
 * loader that never ends would hide the composer's own "not delivered".
 */
const OPENING_MAX_MS = 10_000;

/** The longest delay a browser timer takes; a longer one fires at once. */
const MAX_TIMER_MS = 2_147_483_647;

/** Chat identities the hub mints per connection — there is no history to load. */
const ANONYMOUS_CLIENT_PREFIX = 'anon-';

/** What the store knows about a conversation's history on the server. */
interface IHistoryState {
  /** The newest page was merged at least once in this page session. */
  loaded: boolean;
  /** Where the next older page starts; null when there is none. */
  cursor: string | null;
  hasMore: boolean;
  loadingOlder: boolean;
  /**
   * The newest message stamp the transcript held when it was loaded. Agent
   * content stamped at or before it is already on screen as transcript.
   */
  tailTs: number;
}

/**
 * Sent with attachments when the person typed nothing. The shared
 * SendMessageDto keeps `text` as @IsNotEmpty() because the embed widget and
 * the admin chat post to the same endpoint — relaxing it there to satisfy a
 * console-only case would change validation for every caller.
 */
const EMPTY_TEXT_PLACEHOLDER = ' ';

/** The HTTP status behind a failed call, when the error carries one. */
function statusOf(err: unknown): number | undefined {
  return (err as { response?: { status?: number } } | null)?.response?.status;
}

/**
 * A blob navigated to in a new tab is decoded by the charset in its type.
 * The one the response carried does not always survive the trip into the
 * Blob, and a Cyrillic text shown as Latin-1 is unreadable — every text the
 * API serves is UTF-8, so the type says so before the tab opens.
 */
export function withTextCharset(blob: Blob): Blob {
  if (!/^text\//i.test(blob.type) || /charset=/i.test(blob.type)) return blob;
  return new Blob([blob], { type: `${blob.type.split(';')[0]};charset=utf-8` });
}

/**
 * Show or save a cited document (CLEAN-138). A viewable type opens in a new
 * tab; the rest trigger a download with the name the API gave. The object
 * URL is released once the browser has had time to take it.
 *
 * Viewable is the explicit list in `#bridle/utils/viewableTypes`: the tab
 * shows the blob as a page of this console's origin, so an SVG or an HTML
 * page is saved, whatever family its type is in.
 */
export function openDocument(doc: { blob: Blob; filename: string | null }): void {
  const url = URL.createObjectURL(withTextCharset(doc.blob));
  if (isViewableType(doc.blob.type)) {
    window.open(url, '_blank', 'noopener');
  } else {
    const a = document.createElement('a');
    a.href = url;
    a.download = doc.filename ?? 'document';
    document.body.appendChild(a);
    a.click();
    a.remove();
  }
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

function loadConversationFromStorage(
  storageKey: string | null,
): IBridleMessage[] | null {
  if (typeof window === 'undefined' || !storageKey) return null;
  try {
    const raw = window.localStorage.getItem(storageKey);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as IBridleMessage[];
    return Array.isArray(parsed) ? parsed : null;
  } catch (err) {
    console.warn('[bridle] failed to load persisted conversation', err);
    return null;
  }
}

function saveConversationToStorage(
  storageKey: string | null,
  messages: IBridleMessage[],
): void {
  if (typeof window === 'undefined' || !storageKey) return;
  try {
    window.localStorage.setItem(storageKey, JSON.stringify(messages));
  } catch (err) {
    // Quota exceeded or storage disabled — best-effort, ignore.
    console.warn('[bridle] failed to persist conversation', err);
  }
}

function clearConversationFromStorage(storageKey: string | null): void {
  if (typeof window === 'undefined' || !storageKey) return;
  try {
    window.localStorage.removeItem(storageKey);
  } catch {
    // ignore
  }
}

function loadHubSeqFromStorage(storageKey: string | null): number {
  if (typeof window === 'undefined' || !storageKey) return 0;
  try {
    const seq = Number(window.localStorage.getItem(storageKey));
    return Number.isFinite(seq) && seq > 0 ? seq : 0;
  } catch {
    return 0;
  }
}

function saveHubSeqToStorage(storageKey: string | null, seq: number): void {
  if (typeof window === 'undefined' || !storageKey) return;
  try {
    window.localStorage.setItem(storageKey, String(seq));
  } catch {
    // Best-effort: a lost value only means the hub replays a little more.
  }
}

/**
 * The message id, which is also the `clientMessageId` on the wire.
 * `randomUUID` exists only in a secure context; a console served over plain
 * http on a LAN must still be able to send, so it falls back to an id that is
 * merely unique enough for the hub's ten-minute idempotency window.
 */
function newMessageId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `u-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * The message after a delivery event. The old state is dropped before the new
 * one is spread in, so a `failureCode` never outlives the failure it explained.
 */
function withDelivery(
  message: IBridleMessage,
  event: IDeliveryEvent,
): IBridleMessage {
  const { delivery: _d, failureCode: _f, ...rest } = message;
  return { ...rest, ...nextDelivery(message, event) };
}

/** One live channel and how many mounted chats are holding it open. */
interface IChannelHold {
  channel: IBridleChannel | null;
  holders: number;
  closeTimer?: ReturnType<typeof setTimeout>;
}

function resolveKind(mimeType: string): BridleAttachmentKinds | null {
  if ((IMAGE_MIME_TYPES as readonly string[]).includes(mimeType)) {
    return BridleAttachmentKinds.Image;
  }
  if ((TEXT_MIME_TYPES as readonly string[]).includes(mimeType)) {
    return BridleAttachmentKinds.Text;
  }
  return BridleAttachmentKinds.Binary;
}

export const useBridleStore = defineStore('bridle', () => {
  const conversations = ref<Record<string, IBridleMessage[]>>({});
  /**
   * True from the moment a message is sent until the agent's first visible
   * content lands (or the turn dies). Drives the shimmer status line when no
   * thinking block is open. It does NOT gate the composer: a follow-up while
   * the agent is still answering is a normal thing to send (CLEAN-102).
   */
  const pending = ref<Record<string, boolean>>({});
  const errors = ref<Record<string, IBridleNotice | null>>({});
  /** Conversations already pulled from localStorage. */
  const hydrated = ref<Record<string, boolean>>({});
  /** Live channel state per conversation — what "Reconnecting…" reads. */
  const connection = ref<Record<string, BridleChannelStates>>({});
  /**
   * Live thinking timelines, one per agent turn segment — opened by the
   * first `thinking` step, frozen by the turn's terminal event (or when the
   * socket drops / the stale watchdog fires). Session-only.
   */
  const thinking = ref<Record<string, IBridleThinkingBlock[]>>({});
  /**
   * Set when the hub rejected a share visitor's socket because the link is
   * dead. The share page watches it the way it watches a 403 on the HTTP
   * calls: the verdict is final and turns the page into its revoked state.
   */
  const shareRevoked = ref<Record<string, boolean>>({});
  /**
   * Agents the hub refused this account as "not found" (CLEAN-231), by agent
   * id: the socket was turned away at the handshake, on a message, or closed
   * when access was taken away. The conversation is emptied here; the page
   * that hosts the chat watches this, drops the agent from its list, leaves
   * for the agents, and takes the mark off (`clearUnreachable`).
   */
  const unreachable = ref<Record<string, boolean>>({});

  // Plain maps, not refs: sockets and timers are not view state, and a
  // reactive proxy around a socket.io client would only get in the way.
  /**
   * One channel per conversation, shared by every chat that shows it. The
   * landing hero and the agent page mount the SAME conversation, and during a
   * route change both exist at once — so a channel is held, not owned:
   * `channel` is null while the handshake prerequisites are still in flight,
   * `closeTimer` runs while nobody holds it (see RELEASE_GRACE_MS).
   */
  const channels = new Map<string, IChannelHold>();
  const watchdogs = new Map<string, ReturnType<typeof setTimeout>>();
  /** Next arrival `seq` per conversation — the flow's only ordering key. */
  const nextSeqs = new Map<string, number>();
  /** Highest hub `seq` applied per conversation; what a reconnect reports. */
  const lastHubSeqs = new Map<string, number>();
  /**
   * The chat identity the hub resolved for this conversation (`welcome`). It
   * is also the transcript channel the agent writes to — `admin` for owners
   * and admins, the user id otherwise, a `share-…` name the API keeps for a
   * visitor's proof (RANCH-79) — and the hub is the only side that knows which.
   */
  const hubClientIds = new Map<string, string>();
  /** "Still sending…" timers, keyed by message id. */
  const slowTimers = new Map<string, ReturnType<typeof setTimeout>>();
  /** Turns whose terminal event arrived; straggler steps are ignored. */
  const closedTurns = new Map<string, Set<string>>();
  /** One renew-and-reconnect per rejection, never a loop. */
  const authRetried = new Set<string>();
  /** Files picked but not yet sent, keyed by conversation like everything here. */
  const staged = ref<Record<string, IBridleStagedAttachment[]>>({});
  /** Last rejection, surfaced once and then dismissed by the next action. */
  const attachmentErrors = ref<Record<string, IBridleAttachmentError | null>>({});
  /**
   * Text of a message the console could not send because the session ended
   * mid-flight (CLEAN-72). The composer picks it up again so the person can
   * resend after signing in; consumed once, never persisted.
   */
  const drafts = ref<Record<string, string>>({});
  /**
   * What the person has typed into a conversation's message box and not sent
   * (CLEAN-285). It lives here and not in the composer, which is taken off
   * the screen whenever another agent is opened or a file is dragged over
   * it; and in storage under `draftKey`, so a reload keeps it. Different from
   * `drafts` above: that hands one returned message back, once.
   */
  const composing = ref<Record<string, string>>({});
  /** Conversations whose stored draft has been read (or replaced) already. */
  const composingLoaded = new Set<string>();
  /**
   * When the turn a conversation is in began (CLEAN-285): the moment the
   * person's message was sent, or the first frame of a turn this view did not
   * start. What the agent header's clock counts from; kept until the next
   * turn begins, so the receipt of a finished turn still has its time.
   */
  const turnStartedAt = ref<Record<string, number>>({});
  /**
   * Whether the agent has reported anything for that turn. `pending` alone
   * cannot say: it is true from the send, before the agent has the message.
   */
  const tookTurn = ref<Record<string, boolean>>({});
  /** A silent turn whose end is being looked up: not over until it is known how. */
  const lookingUp = ref<Record<string, boolean>>({});
  /**
   * When the last frame of the turn arrived. Not reactive on purpose: it
   * changes on every frame of a stream, and what reads it (the quiet state,
   * the clock's end) is looked at once a second anyway.
   */
  const lastFrameAt = new Map<string, number>();
  /** The thinking segments that were there before the turn began. */
  const blocksBeforeTurn = new Map<string, WeakSet<object>>();
  /**
   * Conversations this browser holds a channel for right now. `connection`
   * cannot say: it reads "offline" both for a chat that is not open and for
   * an open one whose network dropped, and only the second has a turn to
   * report on.
   */
  const openHere = ref<Record<string, boolean>>({});
  /** Held changes being answered right now, by proposal id. */
  const answeringProposals = ref<Record<string, boolean>>({});
  /** Why the last answer was refused, by conversation: the server's words. */
  const proposalRefusals = ref<Record<string, string>>({});
  /**
   * The messages waiting for the agent, by conversation (CLEAN-245), in the
   * order they will be sent; at most three (`#bridle/utils/queue`). Mirrored
   * in storage under `queueKey`, so a reload or a second tab shows them.
   */
  const queues = ref<Record<string, IQueuedMessage[]>>({});
  /** The queue panel is folded to its header. This session only. */
  const queueFolded = ref<Record<string, boolean>>({});
  /** Conversations whose stored queue was read, and so follow other tabs. */
  const queueLoaded = new Set<string>();
  /** Conversations with a drain under way in this tab: one at a time each. */
  const draining = new Set<string>();
  /** A queued message on its way, by message id: a refused one goes back to the queue. */
  const queuedSends = new Map<string, IQueuedMessage>();
  let queueMirrored = false;
  /**
   * The conversation as the server holds it (CLEAN-136): whether its newest
   * page was merged in, and where the next older one starts.
   */
  const history = ref<Record<string, IHistoryState>>({});
  /** A "New chat" in flight — the single-flight latch, and the spinner. */
  const resetting = ref<Record<string, boolean>>({});
  /** Whether the agent runtime is on the hub; absent until the hub says. */
  const agentOnline = ref<Record<string, boolean>>({});
  /**
   * How the agent's tool servers stand, by conversation (CLEAN-245): the
   * word the hub sends with `agent_status`. Absent when all answer and when
   * the hub has not spoken — both read as "nothing to say".
   */
  const agentTools = ref<Record<string, 'connecting' | 'limited'>>({});
  /**
   * Bumped by every reset of a conversation. The composer is keyed on it, so
   * typed text goes with the conversation it was typed into, and a request
   * that started before a reset can tell its answer is about the old one.
   */
  const epochs = ref<Record<string, number>>({});
  /** History loads in flight — never two for one conversation. */
  const historyLoading = new Set<string>();
  /**
   * Conversations whose first word from the server is still on its way
   * (CLEAN-260): from the moment the channel is asked for until the newest
   * page has been merged, or it is known that none will come. A chat with
   * nothing to show yet reads this to draw a loader instead of the "say
   * hello" starter, which would be a claim that the conversation is empty.
   * Bounded by `OPENING_MAX_MS`: a hub that cannot be reached fires no event.
   */
  const opening = ref<Record<string, boolean>>({});
  const openingTimers = new Map<string, ReturnType<typeof setTimeout>>();
  /**
   * A full request limit, by AGENT id — not by conversation: the allowance is
   * the agent's, so every view of it in this browser waits together
   * (CLEAN-224). Written by a `RATE_LIMITED` ack and by the hub's
   * `agent_limit` event; an entry goes when its `until` passes or the hub
   * says room was made. Session-only: after a reload the hub announces a full
   * hour or day window again, and a full minute one is found by sending.
   */
  const limits = ref<Record<string, IBridleLimit>>({});
  /** Removes a limit when its wait is over, keyed by agent id. */
  const limitTimers = new Map<string, ReturnType<typeof setTimeout>>();
  /** A reconnected chat waiting for the hub to repeat a limit, by agent id. */
  const limitRechecks = new Map<string, ReturnType<typeof setTimeout>>();
  /**
   * The staged files of a message on its way, by message id. They leave the
   * composer at send but are not let go until the hub has answered: a send
   * the limit refuses puts them back, previews and all.
   */
  const heldStaged = new Map<string, IBridleStagedAttachment[]>();
  /**
   * Whether an answer was already awaited when a message went out, by message
   * id, and in what order the messages went. A refused send must leave the
   * "thinking" line exactly as it found it — the limit is about the next
   * message, not the one in progress.
   */
  const awaitedBefore = new Map<string, { awaited: boolean; order: number }>();
  let sendOrder = 0;
  /** Why a message being resent had failed, so a refused resend can say it again. */
  const resendCodes = new Map<string, string>();
  /**
   * Bumped by `resetForAccount`. A request that was open when the account
   * changed compares it on return and drops its answer: that answer belongs
   * to whoever was signed in before (CLEAN-231).
   */
  let accountGeneration = 0;

  // Whose copy the browser keeps (CLEAN-231). The id survives a session that
  // ended by itself, so the same person signing in again finds their page;
  // with nobody signed in a console conversation has no stored copy at all.
  const accountId = (): string | null => useAuthStore().user?.id ?? null;
  const conversationStorageKey = (key: string) =>
    conversationKey(accountId(), key);
  const seqStorageKey = (key: string) => seqKey(accountId(), key);
  const queueStorageKey = (key: string) => queueKey(accountId(), key);
  const draftStorageKey = (key: string) => draftKey(accountId(), key);

  /** The browser's storage, or null where there is none or it is refused. */
  function draftStorage(): IDraftStorage | null {
    try {
      return typeof window === 'undefined' ? null : window.localStorage;
    } catch {
      return null;
    }
  }
  const draftWriter = createDraftWriter(draftStorage);
  // A reload or a closed tab unmounts nothing: write what is still waiting.
  if (
    typeof window !== 'undefined' &&
    typeof window.addEventListener === 'function'
  ) {
    window.addEventListener('pagehide', () => draftWriter.flush());
  }

  // Read side takes the bare `key` — a template already holds the descriptor
  // and passing the whole object just to look up an array buys nothing.
  const messagesFor = (key: string) => conversations.value[key] ?? [];
  const isPending = (key: string) => pending.value[key] === true;
  const errorFor = (key: string) => errors.value[key] ?? null;
  const connectionFor = (key: string) =>
    connection.value[key] ?? BridleChannelStates.Offline;
  const thinkingFor = (key: string) => thinking.value[key] ?? [];
  const isShareRevoked = (key: string) => shareRevoked.value[key] === true;
  const hasOpenThinking = (key: string) =>
    thinkingFor(key).some((b) => b.state === BridleThinkingBlockStates.Thinking);
  const stagedFor = (key: string) => staged.value[key] ?? [];
  const attachmentErrorFor = (key: string) => attachmentErrors.value[key] ?? null;
  const draftFor = (key: string) => drafts.value[key] ?? '';
  const epochFor = (key: string) => epochs.value[key] ?? 0;
  const isResetting = (key: string) => resetting.value[key] === true;
  /** Whether an older page exists, and whether one is on its way. */
  const hasOlder = (key: string) => history.value[key]?.hasMore === true;
  const isLoadingOlder = (key: string) =>
    history.value[key]?.loadingOlder === true;
  /** The conversation is being opened and the server has not answered yet. */
  const isOpening = (key: string) => opening.value[key] === true;

  function setOpening(key: string, on: boolean) {
    const timer = openingTimers.get(key);
    if (timer) clearTimeout(timer);
    openingTimers.delete(key);
    if (!on) {
      delete opening.value[key];
      return;
    }
    opening.value[key] = true;
    openingTimers.set(
      key,
      setTimeout(() => setOpening(key, false), OPENING_MAX_MS),
    );
  }

  function clearDraft(key: string) {
    delete drafts.value[key];
  }

  /**
   * The unsent text of a conversation's message box, read from storage the
   * first time it is asked for. Called by the composer when it mounts, not
   * from a computed: the first call writes into `composing`.
   */
  function loadComposing(key: string): string {
    if (!composingLoaded.has(key)) {
      composingLoaded.add(key);
      const stored = readDraft(draftStorage(), draftStorageKey(key));
      if (stored) composing.value[key] = stored;
    }
    return composing.value[key] ?? '';
  }

  /** The box changed. Kept at once here, and in storage when typing pauses. */
  function setComposing(key: string, text: string) {
    composingLoaded.add(key);
    const next = clampDraft(text);
    if ((composing.value[key] ?? '') === next) return;
    composing.value[key] = next;
    draftWriter.set(draftStorageKey(key), next);
  }

  /**
   * Whether a conversation has unsent text, for a mark beside its agent in
   * the list. Read-only, so it is safe in a computed: it sees what has been
   * loaded, and `primeComposing` is what loads it.
   */
  const hasComposing = (key: string) =>
    (composing.value[key] ?? '').trim().length > 0;

  /**
   * Read the stored drafts of these conversations, once each. The list calls
   * it with the agents it shows, so a draft left yesterday is marked before
   * its chat has been opened today.
   */
  function primeComposing(keys: readonly string[]) {
    for (let i = 0; i < keys.length; i++) {
      const key = keys[i];
      if (key !== undefined) loadComposing(key);
    }
  }

  /** The composer is leaving the screen: write now what was still waiting. */
  function flushComposing(key: string) {
    draftWriter.flush(draftStorageKey(key));
  }

  /** The draft went somewhere (sent, queued) or its conversation started over. */
  function clearComposing(key: string) {
    composingLoaded.add(key);
    delete composing.value[key];
    draftWriter.drop(draftStorageKey(key));
  }

  // ── The turn a conversation is in (CLEAN-285) ───────────────
  // Three plain facts the phase of a turn needs and nothing else recorded:
  // when it began, whether the agent took it, when it was last heard from.
  // `utils/turnPhase.ts` folds them, with what the store already knows, into
  // the one phase the header, the list and the map show.

  /** A turn begins: the person sent a message, or the agent started one. */
  function beginTurn(key: string, at = Date.now()) {
    turnStartedAt.value[key] = at;
    tookTurn.value[key] = false;
    lastFrameAt.set(key, at);
    const before = new WeakSet<object>();
    for (const block of thinkingFor(key)) before.add(block);
    blocksBeforeTurn.set(key, before);
  }

  /**
   * A frame of a turn arrived. `opens` is true for the frames a turn can
   * start with (typing, a step, arriving text): with no turn open they begin
   * one, so a turn this view did not send still has a clock. A closing frame
   * never begins a turn: replayed after a reload it would leave a receipt
   * for a turn nobody watched.
   */
  function noteFrame(key: string, opens: boolean) {
    const known = turnStartedAt.value[key] !== undefined;
    if (opens && (!known || (tookTurn.value[key] && !isAnswering(key)))) {
      beginTurn(key);
    }
    if (turnStartedAt.value[key] === undefined) return;
    lastFrameAt.set(key, Date.now());
    if (!tookTurn.value[key]) tookTurn.value[key] = true;
  }

  /** Whether this browser has the conversation open (a channel is held). */
  const isOpenHere = (key: string) => openHere.value[key] === true;

  function forgetTurn(key: string) {
    delete turnStartedAt.value[key];
    delete tookTurn.value[key];
    lastFrameAt.delete(key);
    blocksBeforeTurn.delete(key);
  }

  /**
   * The turn's start as another source knows it: the server, for a turn that
   * was already running when this view opened the conversation. Only ever
   * moves the start back, so the clock does not restart on a return.
   */
  function seedTurnStart(key: string, at: number) {
    const known = turnStartedAt.value[key];
    if (known !== undefined && known <= at) return;
    turnStartedAt.value[key] = at;
    if (!lastFrameAt.has(key)) lastFrameAt.set(key, Date.now());
  }

  /**
   * What is known about the conversation's turn, as plain data for
   * `turnPhase`. `canDecide` and the open requests are the caller's to add:
   * who may answer a request is not this store's knowledge.
   */
  function turnFactsFor(key: string): ITurnFacts {
    const messages = messagesFor(key);
    let delivery: string | null = null;
    for (let i = messages.length - 1; i >= 0; i--) {
      const m = messages[i];
      if (!m || m.role !== BridleRoleTypes.User) continue;
      if (m.delivery && m.delivery !== BridleDeliveryStates.Delivered) {
        delivery = m.delivery;
      }
      break;
    }
    let pendingRequests = 0;
    let requestAgentId: string | null = null;
    for (let i = 0; i < messages.length; i++) {
      const held = messages[i]?.proposal;
      if (held?.status !== 'pending') continue;
      pendingRequests += 1;
      // The oldest one: what the block above the message box shows first.
      if (requestAgentId === null) requestAgentId = held.agentId;
    }
    const before = blocksBeforeTurn.get(key);
    const steps: ITurnStepFact[] = [];
    if (turnStartedAt.value[key] !== undefined) {
      for (const block of thinkingFor(key)) {
        if (before?.has(block)) continue;
        for (const step of block.steps) {
          steps.push({
            label: step.label,
            done:
              step.state === BridleThinkingStepStates.Done ||
              block.state === BridleThinkingBlockStates.Done,
          });
        }
      }
    }
    return {
      connection: connectionFor(key),
      agentOnline: agentOnlineFor(key),
      delivery,
      answering: isAnswering(key) || lookingUp.value[key] === true,
      tookTurn: tookTurn.value[key] === true,
      steps,
      streaming: messages.some((m) => m.streaming === true),
      errorKey: errorFor(key)?.key ?? null,
      pendingRequests,
      requestAgentId,
      canDecide: false,
      startedAt: turnStartedAt.value[key] ?? null,
      lastFrameAt: lastFrameAt.get(key) ?? null,
    };
  }

  // ── Request limit (CLEAN-224) ───────────────────────────────

  /** The agent's full limit, or null. Reactive: the notice renders from it. */
  const limitFor = (agentId: string): IBridleLimit | null =>
    limits.value[agentId] ?? null;

  /**
   * Whether a send to this conversation's agent would be refused right now.
   * Every send entry point asks this first, so nothing reaches the socket —
   * and nothing more is counted — while the notice is up.
   */
  function isLimited(conv: IBridleConversation): boolean {
    return isLimitActive(limits.value[conv.agentId], performance.now());
  }

  /**
   * Owners and Admins are never refused by the hub, but they receive
   * `agent_limit` like every socket of the agent. Blocking them on it would
   * stop exactly the people the limit does not apply to. A share visitor is a
   * visitor whoever is signed in to this browser.
   */
  function isLimitExempt(conv: IBridleConversation): boolean {
    if (conv.share) return false;
    return useAuthStore().hasRole(UserRoleTypes.Owner, UserRoleTypes.Admin);
  }

  function cancelLimitRecheck(agentId: string) {
    const timer = limitRechecks.get(agentId);
    if (timer) clearTimeout(timer);
    limitRechecks.delete(agentId);
  }

  function clearLimit(agentId: string) {
    const timer = limitTimers.get(agentId);
    if (timer) clearTimeout(timer);
    limitTimers.delete(agentId);
    cancelLimitRecheck(agentId);
    delete limits.value[agentId];
  }

  /**
   * Remove the entry when its wait is over. Measured on the same monotonic
   * clock as `until`: a timer that fires early (clamped, or throttled and
   * caught up) re-arms itself instead of opening the composer too soon.
   */
  function armLimitExpiry(agentId: string) {
    const current = limitTimers.get(agentId);
    if (current) clearTimeout(current);
    const limit = limits.value[agentId];
    if (!limit) return;
    limitTimers.set(
      agentId,
      setTimeout(
        () => {
          limitTimers.delete(agentId);
          const live = limits.value[agentId];
          if (!live) return;
          if (isLimitActive(live, performance.now())) armLimitExpiry(agentId);
          else clearLimit(agentId);
        },
        Math.min(limitRemainingMs(limit, performance.now()), MAX_TIMER_MS),
      ),
    );
  }

  /** A refusal or an announcement: the newest wait replaces the one before. */
  function setLimit(
    agentId: string,
    retryAfterMs: number,
    window: BridleLimitWindows,
  ) {
    cancelLimitRecheck(agentId);
    limits.value[agentId] = limitFrom(performance.now(), retryAfterMs, window);
    armLimitExpiry(agentId);
  }

  function onAgentLimit(conv: IBridleConversation, event: IBridleAgentLimitEvent) {
    const agentId = conv.agentId;
    if (!event.limited) {
      clearLimit(agentId);
      return;
    }
    // An exempt person is not told to wait on an announcement. One who WAS
    // refused all the same is evidently not exempt for the hub, and follows
    // the announcements like everyone else.
    if (isLimitExempt(conv) && !limits.value[agentId]) return;
    setLimit(agentId, event.retryAfterMs, event.window);
  }

  /**
   * The socket is back (`welcome`). The hub repeats a full hour or day window
   * right after it; if it stays silent, the limit was raised or removed while
   * the connection was down and nobody was there to hear `limited: false`.
   * A minute window is never announced, so its entry is left to run out.
   */
  function recheckLimit(agentId: string) {
    const limit = limits.value[agentId];
    // Neither a minute window nor a visitor's own day is ever announced.
    if (!limit || limit.window === 'minute' || limit.window === 'visitor') return;
    cancelLimitRecheck(agentId);
    limitRechecks.set(
      agentId,
      setTimeout(() => {
        limitRechecks.delete(agentId);
        clearLimit(agentId);
      }, LIMIT_RECHECK_MS),
    );
  }

  const isUploading = (key: string) =>
    stagedFor(key).some((a) => a.state === BridleAttachmentStates.Uploading);
  const hasFailedAttachment = (key: string) =>
    stagedFor(key).some((a) => a.state === BridleAttachmentStates.Failed);

  /**
   * Sending is allowed with text OR at least one ready attachment, and is
   * blocked while anything is still uploading or has failed — an incomplete
   * message would reach the agent missing exactly the file it was about.
   * Whether it goes out now or waits its turn is `submit`'s question, not
   * this one's (CLEAN-245).
   */
  function canSend(key: string, draft: string): boolean {
    if (isUploading(key) || hasFailedAttachment(key)) return false;
    const hasReady = stagedFor(key).some(
      (a) => a.state === BridleAttachmentStates.Ready,
    );
    return draft.trim().length > 0 || hasReady;
  }

  /**
   * Replay persisted messages for the given conversation from localStorage.
   * Idempotent — called from the Provider on mount so the chat survives a page
   * refresh. Avoids overwriting an existing in-memory conversation (e.g. if the
   * user navigated away and back without reloading).
   */
  function hydrate(conv: IBridleConversation) {
    const key = conv.key;
    loadQueue(conv);
    if (hydrated.value[key]) return;
    // Nothing is read until it is known whose copy to read (CLEAN-231). Not
    // marked as hydrated either: the copy is still there for its owner.
    const storageKey = conversationStorageKey(key);
    if (!storageKey) return;
    hydrated.value[key] = true;
    if (conversations.value[key]?.length) return;
    const stored = loadConversationFromStorage(storageKey);
    if (stored && stored.length) {
      // Belt and braces: `persist` strips the flag, but a bubble that was
      // stored mid-stream by an older build must not reload as "in progress".
      // Conversations stored before CLEAN-102 carry no `seq`: number them in
      // stored order, which is the order the person saw them arrive in.
      conversations.value[key] = numberLegacy(
        stored.map(({ streaming: _s, ...m }) => m),
      )
        .map((m) =>
          // A message that was still on its way when the page went away: its
          // ack was owed to a socket that no longer exists. Say so, and let
          // the person decide — resending is safe, the id is the same.
          m.role === BridleRoleTypes.User && m.delivery
            ? withDelivery(m, { type: 'pageLoad' })
            : m,
        )
        // From the stored copy, not from this session: the history load
        // treats these as a cache of the last view (CLEAN-136).
        .map((m) => ({ ...m, cached: true }));
      nextSeqs.set(key, nextSeq(conversations.value[key]));
      persist(conv);
    }
  }

  /** Hand out the next arrival number — messages and thinking blocks alike. */
  function takeSeq(key: string): number {
    const seq =
      nextSeqs.get(key) ?? nextSeq([...messagesFor(key), ...thinkingFor(key)]);
    nextSeqs.set(key, seq + 1);
    return seq;
  }

  function persist(conv: IBridleConversation) {
    const messages = conversations.value[conv.key];
    if (messages && messages.length) {
      saveConversationToStorage(
        conversationStorageKey(conv.key),
        messages
          .slice(-STORED_COPY_MAX)
          .map(({ streaming: _s, cached: _c, ...m }) => m),
      );
    } else {
      clearConversationFromStorage(conversationStorageKey(conv.key));
    }
  }

  /**
   * Every message enters the conversation here or in `onStream`, and both
   * stamp it with the next arrival `seq`: the order things reached THIS
   * screen is the order the person experienced, whatever the clocks say.
   */
  function appendMessage(conv: IBridleConversation, message: IBridleMessage) {
    if (!conversations.value[conv.key]) conversations.value[conv.key] = [];
    conversations.value[conv.key].push({ ...message, seq: takeSeq(conv.key) });
    persist(conv);
  }

  function findMessage(key: string, id: string): IBridleMessage | undefined {
    return conversations.value[key]?.find((m) => m.id === id);
  }

  /** Replace one message in place — the list keeps its order and its `seq`s. */
  function replaceMessage(conv: IBridleConversation, next: IBridleMessage) {
    const list = conversations.value[conv.key];
    const index = list?.findIndex((m) => m.id === next.id) ?? -1;
    if (!list || index === -1) return;
    list[index] = next;
    persist(conv);
  }

  // ── Hub sequence ───────────────────────────────────────────

  /** Highest hub `seq` applied, read back from storage on first use. */
  function lastHubSeq(key: string): number {
    let seq = lastHubSeqs.get(key);
    if (seq === undefined) {
      seq = loadHubSeqFromStorage(seqStorageKey(key));
      lastHubSeqs.set(key, seq);
    }
    return seq;
  }

  /**
   * Gate for every hub frame. A frame at or below the highest `seq` already
   * applied is a replay overlap and is dropped; a frame without a `seq` comes
   * from a hub that predates sequencing and is always live. `save: false` is
   * for stream chunks: the final frame saves, and a value that lags only
   * makes the hub replay a few frames that are dropped here again.
   */
  function acceptSeq(key: string, seq: number | undefined, save = true) {
    if (seq === undefined) return true;
    if (seq <= lastHubSeq(key)) return false;
    lastHubSeqs.set(key, seq);
    if (save) saveHubSeqToStorage(seqStorageKey(key), seq);
    return true;
  }

  // ── Attachments ────────────────────────────────────────────

  /**
   * Validate a picked file against the client mirror of the API's limits.
   * Returns a translation key rather than a sentence — copy assembled in
   * script is invisible to the i18n extraction sweep.
   */
  function validate(
    key: string,
    file: File,
    pendingBytes: number,
  ): IBridleAttachmentError | null {
    if (stagedFor(key).length >= MAX_ATTACHMENTS_PER_MESSAGE) {
      return {
        key: 'chat.attach_limit',
        params: { count: MAX_ATTACHMENTS_PER_MESSAGE },
      };
    }
    if (file.size === 0) {
      return { key: 'chat.error_empty', params: { name: file.name } };
    }
    if (file.size > MAX_ATTACHMENT_BYTES) {
      return {
        key: 'chat.error_size',
        params: { name: file.name, limitBytes: MAX_ATTACHMENT_BYTES },
      };
    }
    if (pendingBytes + file.size > MAX_MESSAGE_ATTACHMENT_BYTES) {
      return {
        key: 'chat.error_total',
        params: { limitBytes: MAX_MESSAGE_ATTACHMENT_BYTES },
      };
    }
    return null;
  }

  /**
   * Stage a selection. A rejected file never blocks the acceptable ones
   * alongside it — picking five files where one is a .zip stages four.
   */
  function stageFiles(conv: IBridleConversation, files: File[] | FileList) {
    const key = conv.key;
    const list = Array.from(files);
    if (!list.length) return;
    if (!staged.value[key]) staged.value[key] = [];
    attachmentErrors.value[key] = null;

    let pendingBytes = stagedFor(key).reduce((sum, a) => sum + a.size, 0);

    for (const file of list) {
      const mimeType = resolveMimeType(file);
      const allowed = ALLOWED_SET.has(mimeType);
      const problem = !allowed
        ? { key: 'chat.error_type', params: { name: file.name } }
        : validate(key, file, pendingBytes);

      if (problem) {
        attachmentErrors.value[key] = problem;
        continue;
      }

      const kind = resolveKind(mimeType) ?? BridleAttachmentKinds.Binary;
      const staging: IBridleStagedAttachment = {
        localId: `a-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        file,
        name: file.name,
        size: file.size,
        mimeType,
        kind,
        previewUrl:
          kind === BridleAttachmentKinds.Image ? URL.createObjectURL(file) : null,
        state: BridleAttachmentStates.Uploading,
        progress: 0,
        remoteId: null,
        error: null,
      };

      staged.value[key].push(staging);
      pendingBytes += file.size;
      void upload(conv, staging.localId);
    }
  }

  function findStaged(
    key: string,
    localId: string,
  ): IBridleStagedAttachment | undefined {
    return staged.value[key]?.find((a) => a.localId === localId);
  }

  async function upload(conv: IBridleConversation, localId: string) {
    const key = conv.key;
    const entry = findStaged(key, localId);
    if (!entry) return;

    entry.state = BridleAttachmentStates.Uploading;
    entry.progress = 0;
    entry.error = null;

    try {
      const stored = await getService().uploadAttachment(
        conv.agentId,
        entry.file,
        (percent) => {
          // The chip may have been removed mid-flight.
          const live = findStaged(key, localId);
          if (live) live.progress = percent;
        },
        conv.share,
      );
      const live = findStaged(key, localId);
      if (!live) return;
      live.remoteId = stored.id;
      live.kind = stored.kind;
      live.mimeType = stored.mimeType;
      live.progress = 100;
      live.state = BridleAttachmentStates.Ready;
    } catch (err) {
      const live = findStaged(key, localId);
      if (!live) return;
      // Failure is recorded against this file only. The draft text and every
      // other staged file are untouched — losing a written message because one
      // upload broke is the worst outcome here.
      live.state = BridleAttachmentStates.Failed;
      live.error = {
        key: 'chat.attachment_failed',
        params: { name: live.name },
      };
      console.warn('[bridle] attachment upload failed', err);
    }
  }

  function retryStaged(conv: IBridleConversation, localId: string) {
    const entry = findStaged(conv.key, localId);
    if (!entry || entry.state === BridleAttachmentStates.Uploading) return;
    void upload(conv, localId);
  }

  function revoke(entry: IBridleStagedAttachment) {
    if (entry.previewUrl) URL.revokeObjectURL(entry.previewUrl);
  }

  function removeStaged(conv: IBridleConversation, localId: string) {
    const list = staged.value[conv.key];
    if (!list) return;
    const index = list.findIndex((a) => a.localId === localId);
    if (index < 0) return;
    revoke(list[index]);
    list.splice(index, 1);
    attachmentErrors.value[conv.key] = null;
  }

  function clearStaged(conv: IBridleConversation) {
    for (const entry of staged.value[conv.key] ?? []) revoke(entry);
    staged.value[conv.key] = [];
    attachmentErrors.value[conv.key] = null;
  }

  function dismissAttachmentError(conv: IBridleConversation) {
    attachmentErrors.value[conv.key] = null;
  }

  /**
   * Read a sent attachment back so the transcript can show it. Not cached
   * here: the caller turns the blob into an object URL and owns revoking it,
   * and a cache in the store would keep every image of every conversation
   * alive for the life of the tab.
   */
  function fetchAttachment(conv: IBridleConversation, attachmentId: string) {
    return getService().fetchAttachment(conv.agentId, attachmentId, conv.share);
  }

  // ── Live channel ───────────────────────────────────────────

  function armWatchdog(conv: IBridleConversation) {
    const key = conv.key;
    const current = watchdogs.get(key);
    if (current) clearTimeout(current);
    watchdogs.set(
      key,
      setTimeout(() => {
        watchdogs.delete(key);
        void onTurnStale(conv);
      }, THINKING_STALE_MS),
    );
  }

  /**
   * The watchdog's verdict. It also fires, harmlessly, a while after every
   * turn that ended well — nothing disarms it on the last frame — so the
   * safety net is reserved for a turn that was still visibly open: the agent
   * may well have answered (its log says so) while the frames never reached
   * this browser. Ask the transcript before telling the person it went wrong.
   */
  async function onTurnStale(conv: IBridleConversation) {
    const key = conv.key;
    // Text that stopped arriving is an open turn too (CLEAN-285): a stream
    // cut off halfway used to keep its message "streaming" for ever, because
    // nothing but `stream_end` ever cleared it.
    const streaming = messagesFor(key).filter((m) => m.streaming === true);
    const open =
      isPending(key) || hasOpenThinking(key) || streaming.length > 0;
    // Without this the turn reads as answered while the transcript is asked,
    // and the person is told "replied" right before "did not finish".
    if (open) lookingUp.value[key] = true;
    pending.value[key] = false;
    closeAllTurns(key);
    for (const message of streaming) message.streaming = false;
    if (!open) return;
    if (!(await recoverFromTranscript(conv))) {
      errors.value[key] = { key: 'chat.error_turn_unfinished' };
    }
    delete lookingUp.value[key];
  }

  /**
   * Append the agent messages the transcript holds and the screen does not.
   * Returns whether anything was recovered. A failed read is "nothing
   * recovered", never an error of its own — this is the fallback already.
   */
  async function recoverFromTranscript(conv: IBridleConversation) {
    const key = conv.key;
    const channel = hubClientIds.get(key);
    if (!channel) return false;
    const generation = accountGeneration;
    let tail: IBridleMessage[];
    try {
      const page = await getService().transcriptPage(
        conv.agentId,
        channel,
        null,
        conv.share,
      );
      tail = page.messages;
    } catch (err) {
      console.warn('[bridle] transcript read failed', err);
      return false;
    }
    // The answer is about the account that asked (CLEAN-231).
    if (generation !== accountGeneration) return false;
    // Measured against the screen as it is NOW: the answer may have arrived
    // over the socket while the request was in flight.
    const missed = missedReplies(messagesFor(key), tail);
    for (const m of missed) {
      appendMessage(conv, {
        id: m.id,
        role: BridleRoleTypes.Agent,
        text: m.text,
        ts: m.ts,
        // A recovered answer keeps its sources (CLEAN-138): the list is
        // part of the answer, not of the frame that was missed.
        ...(m.sources?.length ? { sources: m.sources } : {}),
      });
    }
    // Proposal cards (CLEAN-112) have no text to match on: by id, and a
    // card already on screen takes the transcript's state (it may have been
    // applied from the admin console meanwhile).
    let cards = 0;
    for (const m of tail) {
      if (!m.proposal) continue;
      const existing = findMessage(key, m.id);
      if (!existing) {
        appendMessage(conv, m);
        cards++;
      } else if (existing.proposal?.status !== m.proposal.status) {
        replaceMessage(conv, { ...existing, proposal: m.proposal });
      }
    }
    return missed.length > 0 || cards > 0;
  }

  // ── History ────────────────────────────────────────────────
  // The server's transcript is the conversation (CLEAN-136). The console used
  // to show only what this browser had seen: anything written in the admin
  // console, on another device or in another browser was missing, and the one
  // catch-up path above restores the agent's answers only.

  /**
   * Load the newest transcript page and merge it into what is on screen.
   * Once per conversation per page session — a socket that drops and returns
   * is filled by the hub's replay — and again only after a load that failed.
   * A failure changes nothing: the stored copy stands in until one succeeds.
   */
  async function loadHistory(conv: IBridleConversation) {
    const key = conv.key;
    const channel = hubClientIds.get(key);
    // Nothing to wait for: no history exists for this identity, or it is
    // on screen already.
    if (
      !channel ||
      channel.startsWith(ANONYMOUS_CLIENT_PREFIX) ||
      history.value[key]?.loaded
    ) {
      setOpening(key, false);
      return;
    }
    if (historyLoading.has(key)) return;

    historyLoading.add(key);
    setOpening(key, true);
    // A reset while the request is open makes its answer a page of the
    // conversation that was just closed; an account change makes it a page
    // of somebody else's.
    const epoch = epochFor(key);
    const generation = accountGeneration;
    try {
      const page = await getService().transcriptPage(
        conv.agentId,
        channel,
        null,
        conv.share,
      );
      if (generation !== accountGeneration) return;
      if (epochFor(key) !== epoch) return;

      // Measured against the screen as it is NOW: messages may have been
      // sent or received while the request was in flight.
      const merged = mergeTranscript(messagesFor(key), page, Date.now());
      // Narration the agent wrote before its tool calls replays inside the
      // thinking timeline, not as bubbles (CLEAN-189).
      const folded = foldReplayedInterim(merged.messages);
      conversations.value[key] = folded.messages;
      // Session-only blocks whose turn the transcript took over are plain
      // history now; an open one, and anything below the cut, stays. Blocks
      // a previous load built from replayed bubbles are rebuilt from this
      // page, so they go whatever their place.
      const cut = merged.cutSeq;
      const session = thinkingFor(key).filter(
        (b) =>
          !isReplayBlock(b) &&
          (cut === null ||
            b.state === BridleThinkingBlockStates.Thinking ||
            (b.seq ?? Number.MAX_SAFE_INTEGER) > cut),
      );
      thinking.value[key] = [...folded.blocks, ...session];
      nextSeqs.set(key, nextSeq([...folded.messages, ...thinkingFor(key)]));

      let tailTs = 0;
      for (const m of page.messages) if (m.ts > tailTs) tailTs = m.ts;
      history.value[key] = {
        loaded: true,
        cursor: page.nextCursor,
        hasMore: page.hasMore,
        loadingOlder: false,
        tailTs,
      };
      persist(conv);
    } catch (err) {
      console.warn('[bridle] history load failed', err);
    } finally {
      // Not the next account's load of the same key.
      if (generation === accountGeneration) {
        historyLoading.delete(key);
        // Merged, or failed: either way there is nothing more to wait for,
        // and the same render that shows the page takes the loader away.
        setOpening(key, false);
      }
    }
  }

  /**
   * Prepend the next older page. Returns how many messages it added so the
   * chat can keep the reading position. Numbered below everything on screen:
   * nothing already there changes its `seq`, its place or its render key.
   */
  async function loadOlder(conv: IBridleConversation): Promise<number> {
    const key = conv.key;
    const state = history.value[key];
    const channel = hubClientIds.get(key);
    if (!state || !channel) return 0;
    if (state.loadingOlder || !state.hasMore || !state.cursor) return 0;

    state.loadingOlder = true;
    const epoch = epochFor(key);
    const generation = accountGeneration;
    try {
      const page = await getService().transcriptPage(
        conv.agentId,
        channel,
        state.cursor,
        conv.share,
      );
      if (generation !== accountGeneration) return 0;
      if (epochFor(key) !== epoch) return 0;

      const list = messagesFor(key);
      const known = new Set(list.map((m) => m.id));
      const fresh = page.messages.filter((m) => !known.has(m.id));
      let floor = 1;
      for (const item of [...list, ...thinkingFor(key)]) {
        if (typeof item.seq === 'number' && item.seq < floor) floor = item.seq;
      }
      const older = fresh.map((m, i) => ({
        ...m,
        seq: floor - fresh.length + i,
      }));
      // Narration replays inside the timeline here too (CLEAN-189).
      const folded = foldReplayedInterim(older);
      conversations.value[key] = [...folded.messages, ...list];
      if (folded.blocks.length) {
        thinking.value[key] = [...folded.blocks, ...thinkingFor(key)];
      }
      state.cursor = page.nextCursor;
      state.hasMore = page.hasMore;
      return folded.messages.length;
    } catch (err) {
      console.warn('[bridle] older history load failed', err);
      return 0;
    } finally {
      // Looked up again: a reset in the meantime replaced the record.
      const current = history.value[key];
      if (current && generation === accountGeneration) {
        current.loadingOlder = false;
      }
    }
  }

  /**
   * Agent content stamped at or before the transcript's newest message is
   * already on screen as transcript. It comes back when the hub replays a
   * turn that finished while this chat was closed — under wire ids the
   * transcript does not share, so the id check cannot catch it. Both stamps
   * are the runtime's clock, which is what makes them comparable. Twin of
   * the admin store's `_isTranscriptContent`; interim for the same reason.
   */
  function isTranscriptContent(key: string, ts: number | null): boolean {
    const state = history.value[key];
    return !!state?.loaded && typeof ts === 'number' && ts <= state.tailTs;
  }

  function disarmWatchdog(key: string) {
    const current = watchdogs.get(key);
    if (current) clearTimeout(current);
    watchdogs.delete(key);
  }

  function freezeBlock(block: IBridleThinkingBlock) {
    block.state = BridleThinkingBlockStates.Done;
    block.steps = block.steps.map((s) => ({
      ...s,
      state: BridleThinkingStepStates.Done,
    }));
  }

  /**
   * Seal (collapse) every open segment. The turns stay open — later steps of
   * the same turn open a fresh segment below the newest message.
   */
  function freezeOpenThinking(key: string) {
    for (const b of thinkingFor(key)) {
      if (b.state === BridleThinkingBlockStates.Thinking) freezeBlock(b);
    }
  }

  /**
   * A live narration bubble joins the thinking timeline (CLEAN-189). Its
   * first chunk sealed the open segment; with the bubble gone that segment is
   * the tail of the flow again, so it reopens and takes the step. With no
   * segment yet the step opens one under a placeholder turn — the turn's
   * first thinking step adopts it (see `onThinking`).
   */
  function foldInterim(
    conv: IBridleConversation,
    bubble: { id: string; text: string; ts: number },
  ) {
    const key = conv.key;
    if (!thinking.value[key]) thinking.value[key] = [];
    const blocks = thinking.value[key];
    let block = trailingBlock(messagesFor(key), blocks);
    if (block) {
      block.state = BridleThinkingBlockStates.Thinking;
    } else {
      block = {
        turnId: INTERIM_TURN,
        seg: 0,
        steps: [],
        state: BridleThinkingBlockStates.Thinking,
        ts: bubble.ts,
        seq: takeSeq(key),
      };
      blocks.push(block);
    }
    block.steps.push(interimStep(bubble));
    // The agent is still working — keep the shimmer alive and the watchdog fed.
    pending.value[key] = true;
    armWatchdog(conv);
  }

  /** Terminal paths (watchdog, hub rejection, the channel closing): seal
   *  segments AND close their turns so a straggler step cannot resurrect a
   *  zombie segment. A socket that merely dropped is NOT one of them. */
  function closeAllTurns(key: string) {
    const closed = closedTurns.get(key) ?? new Set<string>();
    for (const b of thinkingFor(key)) closed.add(b.turnId);
    closedTurns.set(key, closed);
    freezeOpenThinking(key);
    disarmWatchdog(key);
  }

  function onThinking(conv: IBridleConversation, e: IBridleThinkingEvent) {
    const key = conv.key;
    if (!acceptSeq(key, e.seq)) return;
    noteFrame(key, !(e.done || !e.step));
    if (!thinking.value[key]) thinking.value[key] = [];
    const blocks = thinking.value[key];
    const closed = closedTurns.get(key) ?? new Set<string>();
    closedTurns.set(key, closed);
    const turnBlocks = blocks.filter((b) => b.turnId === e.turnId);

    if (e.done || !e.step) {
      // Terminal event — freeze every segment and refuse stragglers.
      for (const b of turnBlocks) freezeBlock(b);
      closed.add(e.turnId);
      return;
    }
    if (closed.has(e.turnId)) return;

    // `done` updates land in whichever segment holds the step id — the
    // segment may have sealed while the tool was still running.
    const step = e.step;
    const owner = turnBlocks.find((b) => b.steps.some((s) => s.id === step.id));
    if (owner) {
      owner.steps = owner.steps.map((s) => (s.id === step.id ? step : s));
      pending.value[key] = true;
      armWatchdog(conv);
      return;
    }

    // New step: continue the trailing open segment, or open a fresh one
    // below the newest message (segments seal when content lands).
    let block = turnBlocks[turnBlocks.length - 1];
    if (!block || block.state === BridleThinkingBlockStates.Done) {
      // Narration folded in before any step named the turn (CLEAN-189): that
      // block is this turn's — the steps continue in it.
      const orphan = trailingBlock(messagesFor(key), blocks);
      if (
        orphan &&
        orphan.turnId === INTERIM_TURN &&
        orphan.state === BridleThinkingBlockStates.Thinking
      ) {
        orphan.turnId = e.turnId;
        block = orphan;
      }
    }
    if (!block || block.state === BridleThinkingBlockStates.Done) {
      // Linear conversation: a new turn's first step closes other turns.
      for (const b of blocks) {
        if (
          b.turnId !== e.turnId &&
          b.state === BridleThinkingBlockStates.Thinking
        ) {
          freezeBlock(b);
          closed.add(b.turnId);
        }
      }
      // Anchored by arrival, like a message: below everything on screen
      // now, above whatever lands next. `ts` is the agent's clock and says
      // nothing about where the block belongs.
      block = {
        turnId: e.turnId,
        seg: turnBlocks.length,
        steps: [],
        state: BridleThinkingBlockStates.Thinking,
        ts: e.ts,
        seq: takeSeq(key),
      };
      blocks.push(block);
    }
    block.steps.push(step);
    // Steps mean the agent is working — keep the shimmer alive through tool
    // execution and re-arm the watchdog.
    pending.value[key] = true;
    armWatchdog(conv);
  }

  function onStream(
    conv: IBridleConversation,
    reply: IBridleReply,
    done: boolean,
  ) {
    const key = conv.key;
    if (!acceptSeq(key, reply.seq, done)) return;
    noteFrame(key, !done);
    // Streaming is activity too — keep the stale watchdog fed, so an open
    // block only freezes when the turn truly went silent, and so text that
    // stops arriving is noticed at all (CLEAN-285): with no step list open
    // nothing used to watch a stream.
    if (!done) armWatchdog(conv);
    const list = conversations.value[key] ?? (conversations.value[key] = []);
    const index = reply.messageId
      ? list.findIndex((m) => m.id === reply.messageId)
      : -1;
    if (done && reply.interim) {
      // Narration before a tool call (CLEAN-189): not a reply. The bubble
      // leaves the flow and its text joins the thinking timeline.
      const shown = index !== -1 ? list[index] : undefined;
      if (shown) {
        list.splice(index, 1);
        persist(conv);
      } else if (!reply.text.trim() || isTranscriptContent(key, reply.ts)) {
        return;
      }
      foldInterim(conv, {
        id: reply.messageId || `a-${Date.now()}`,
        // The final frame's text is the checked one; the streamed bubble only
        // stands in when the frame carries none.
        text: reply.text || (shown?.text ?? ''),
        ts: reply.ts ?? Date.now(),
      });
      return;
    }
    if (index !== -1) {
      const current = list[index];
      list[index] = { ...current, text: reply.text, streaming: !done };
    } else {
      // No bubble for an empty first chunk — wait until the runtime actually
      // has visible content.
      if (!reply.text.trim()) {
        if (done) pending.value[key] = false;
        return;
      }
      // A replayed frame of an answer the loaded history already shows.
      if (isTranscriptContent(key, reply.ts)) return;
      // First visible chunk of a new bubble — seal the open segment so
      // subsequent steps continue below this message.
      freezeOpenThinking(key);
      list.push({
        id: reply.messageId || `a-${Date.now()}`,
        role: BridleRoleTypes.Agent,
        text: reply.text,
        ts: reply.ts ?? Date.now(),
        seq: takeSeq(key),
        ...(done ? {} : { streaming: true }),
      });
    }
    // Content is on screen: the composer opens up again.
    pending.value[key] = false;
    // Persisting per chunk would hammer localStorage for nothing — the final
    // frame carries the whole text.
    if (done) persist(conv);
  }

  function onMessage(conv: IBridleConversation, reply: IBridleReply) {
    const key = conv.key;
    if (!acceptSeq(key, reply.seq)) return;
    noteFrame(key, false);
    pending.value[key] = false;
    if (!reply.text.trim()) return;
    // A message already on screen — replayed after a reload that lost the
    // hub sequence, say — updates its bubble and never adds a second one.
    const existing = reply.messageId ? findMessage(key, reply.messageId) : null;
    if (existing) {
      replaceMessage(conv, { ...existing, text: reply.text });
      return;
    }
    // A replayed frame of an answer the loaded history already shows.
    if (isTranscriptContent(key, reply.ts)) return;
    // Content lands below the open segment — seal it so the next step opens
    // a fresh segment under this message (turn stays open).
    freezeOpenThinking(key);
    appendMessage(conv, {
      id: reply.messageId || `a-${Date.now()}`,
      role: BridleRoleTypes.Agent,
      text: reply.text,
      ts: reply.ts ?? Date.now(),
    });
  }

  /**
   * One bubble's sources (CLEAN-138). The frame follows the bubble's own
   * final frame and carries the corrected text, so both land on the record
   * at once — components render by id and never keep a second copy of the
   * list (docs/state.md). A frame for a bubble that is not on screen has
   * nowhere to go; the transcript will carry the list on the next load.
   */
  function onSources(conv: IBridleConversation, frame: IBridleSourcesFrame) {
    const key = conv.key;
    if (!acceptSeq(key, frame.seq)) return;
    const existing = findMessage(key, frame.messageId);
    if (!existing) return;
    replaceMessage(conv, {
      ...existing,
      ...(frame.text ? { text: frame.text } : {}),
      sources: frame.sources,
      streaming: false,
    });
    persist(conv);
  }

  // ── Cited sources (CLEAN-138) ─────────────────────────────────
  // Opening and rating address the citation, not the knowledge source; the
  // API decides what this reader may do and the store only shows the answer.

  /** Open the document behind knowledge source `n` of a bubble, in a new tab or as a download. */
  async function openSource(
    conv: IBridleConversation,
    messageId: string,
    n: number,
  ): Promise<void> {
    const key = conv.key;
    try {
      const doc = await getService().openCitedSource(
        conv.agentId,
        messageId,
        n,
        conv.share,
      );
      openDocument(doc);
    } catch (err) {
      const status = statusOf(err);
      // The API's refusal codes map to copy; anything else is "couldn't".
      errors.value[key] = {
        key:
          status === 403
            ? 'chat.source_locked'
            : status === 410
              ? 'chat.source_gone'
              : 'chat.source_open_failed',
      };
    }
  }

  /**
   * Like, dislike or withdraw (`null`) the reader's verdict on knowledge
   * source `n` of a bubble. Optimistic: the record changes first and is put
   * back if the API refuses (docs/state.md rule 5).
   */
  async function rateSource(
    conv: IBridleConversation,
    messageId: string,
    n: number,
    rating: 1 | -1 | null,
  ): Promise<void> {
    const key = conv.key;
    const message = findMessage(key, messageId);
    const entry = message?.sources?.find((s) => s.n === n);
    if (!message || !entry) return;
    const before = entry.myRating;
    const patched = (value: 1 | -1 | undefined): IBridleMessage => ({
      ...message,
      sources: message.sources!.map((s) =>
        s.n === n
          ? { ...s, ...(value === undefined ? { myRating: undefined } : { myRating: value }) }
          : s,
      ),
    });
    replaceMessage(conv, patched(rating ?? undefined));
    try {
      await getService().rateCitedSource(
        conv.agentId,
        messageId,
        n,
        rating,
        conv.share,
      );
      persist(conv);
    } catch (err) {
      // Put the record back exactly as it was; the message under the chat
      // says the verdict did not go through.
      const current = findMessage(key, messageId);
      if (current) replaceMessage(conv, { ...current, sources: patched(before).sources });
      errors.value[key] = {
        key: statusOf(err) === 410 ? 'chat.source_gone' : 'chat.source_rating_failed',
      };
    }
  }

  async function onRejected(conv: IBridleConversation, code: string) {
    const key = conv.key;
    pending.value[key] = false;
    closeAllTurns(key);
    setOpening(key, false);

    if (conv.share) {
      if (SHARE_DEAD_CODES.has(code)) {
        shareRevoked.value[key] = true;
        return;
      }
      errors.value[key] = { key: 'chat.error_rejected', params: { code } };
      return;
    }

    // A signed-in person does not reach this agent (any more). Not an error
    // to show under a chat: there is no chat to show it under.
    if (code === AGENT_GONE_CODE) {
      dropUnreachable(conv);
      return;
    }

    const auth = useAuthStore();
    if (
      RENEWABLE_CODES.has(code) ||
      (TOKENLESS_CODES.has(code) && auth.user)
    ) {
      // One refresh + reconnect covers a token that expired while the tab was
      // asleep; if the session itself is gone, say so — the session-ended
      // dialog replaces the "Reconnecting…" limbo (CLEAN-72).
      if (!authRetried.has(key) && (await auth.refresh())) {
        authRetried.add(key);
        channels.get(key)?.channel?.reconnect();
      } else {
        handBackUnsent(conv);
        auth.endSession(code);
      }
      return;
    }
    errors.value[key] = { key: 'chat.error_rejected', params: { code } };
  }

  /**
   * The session ended under a message that never left (CLEAN-72): put its
   * text back in the composer, so signing in again leads straight to sending
   * it. This is the ONE path that still hands text back — everywhere else an
   * unsent message stays in the conversation as "not delivered", which
   * survives a reload and cannot be retyped into a duplicate. Moved, not
   * copied, for the same reason. A message with files stays where it is: the
   * composer can take the words back, not the uploads.
   */
  function handBackUnsent(conv: IBridleConversation) {
    const key = conv.key;
    const list = messagesFor(key);
    const last = list[list.length - 1];
    if (!last || last.role !== BridleRoleTypes.User) return;
    const unsent =
      last.delivery === BridleDeliveryStates.Sending ||
      last.delivery === BridleDeliveryStates.Slow ||
      (last.delivery === BridleDeliveryStates.Failed &&
        last.failureCode === FAILURE_OFFLINE);
    if (!unsent || !last.text || last.attachments?.length) return;
    drafts.value[key] = last.text;
    removeMessage(conv, last.id);
  }

  /** Every frame of one channel lands here, gated by `acceptSeq`. */
  function channelEvents(conv: IBridleConversation): IBridleChannelEvents {
    const key = conv.key;
    return {
      onConnected() {
        connection.value[key] = BridleChannelStates.Connected;
        authRetried.delete(key);
      },
      onDisconnected() {
        // Only the badge changes. A dropped socket reconnects on its own and
        // the hub replays what the gap swallowed (`lastSeq`), so the turn is
        // left open: if it really died, the watchdog says so — after asking
        // the transcript (CLEAN-102, research F4).
        connection.value[key] = BridleChannelStates.Offline;
        // The answer being waited for was this socket's to bring.
        setOpening(key, false);
      },
      onWelcome: (welcome) => onWelcome(conv, welcome),
      onRejected: (code) => void onRejected(conv, code),
      onMessageError(message, seq) {
        if (!acceptSeq(key, seq)) return;
        pending.value[key] = false;
        errors.value[key] = message
          ? { key: 'chat.error_message', params: { message } }
          : { key: 'chat.error_generic' };
      },
      onTyping(seq) {
        if (!acceptSeq(key, seq)) return;
        noteFrame(key, true);
        pending.value[key] = true;
        armWatchdog(conv);
      },
      onThinking: (e) => onThinking(conv, e),
      onStream: (reply, done) => onStream(conv, reply, done),
      onMessage: (reply) => onMessage(conv, reply),
      onSources: (frame) => onSources(conv, frame),
      onUserMessage: (message) => onUserMessage(conv, message),
      onProposal: (proposal, seq) => onProposal(conv, proposal, seq),
      onProposalUpdate: (update, seq) => onProposalUpdate(conv, update, seq),
      onReset(seq) {
        // From this view, another tab, another device or the admin console:
        // every screen on the conversation reaches "empty" through here.
        if (!acceptSeq(key, seq)) return;
        applyReset(conv);
      },
      onAgentStatus(connected, tools) {
        agentOnline.value[key] = connected;
        // An agent off the hub has no tool state to speak of.
        if (connected && tools) agentTools.value[key] = tools;
        else delete agentTools.value[key];
      },
      onAgentLimit: (event) => onAgentLimit(conv, event),
    };
  }

  /**
   * A file change proposal (CLEAN-112): one agent-side bubble carrying the
   * read-only snapshot. Persisted with the conversation like any message.
   */
  function onProposal(
    conv: IBridleConversation,
    proposal: IBridleProposalSnapshot,
    seq?: number,
  ) {
    if (!acceptSeq(conv.key, seq)) return;
    const message = proposalBubble(proposal);
    if (findMessage(conv.key, message.id)) return;
    appendMessage(conv, message);
  }

  /** The bubble that carries one proposal card. */
  function proposalBubble(proposal: IBridleProposalSnapshot): IBridleMessage {
    return {
      id: proposalMessageId(proposal.id),
      role: BridleRoleTypes.Agent,
      text: '',
      ts: proposalTs(proposal),
      proposal,
    };
  }

  function onProposalUpdate(
    conv: IBridleConversation,
    update: IBridleProposalUpdate,
    seq?: number,
  ) {
    if (!acceptSeq(conv.key, seq)) return;
    const id = proposalMessageId(update.proposalId);
    const existing = findMessage(conv.key, id);
    if (!existing?.proposal) return;
    replaceMessage(conv, {
      ...existing,
      proposal: {
        ...existing.proposal,
        status: update.status,
        actedAt: new Date(update.actedAt).toISOString(),
        reason: update.reason,
        restartRequired: update.restartRequired ?? existing.proposal.restartRequired,
      },
    });
  }

  function onWelcome(conv: IBridleConversation, welcome: IBridleWelcome) {
    const key = conv.key;
    if (welcome.clientId) hubClientIds.set(key, welcome.clientId);
    // A limit held from before the socket dropped is confirmed by the hub's
    // announcement, which follows this frame — or it is gone (CLEAN-224).
    recheckLimit(conv.agentId);
    // Now that the hub has said which conversation this is, show it as the
    // server holds it. A no-op after the first successful load.
    void loadHistory(conv);
    if (welcome.seq === null || welcome.seq >= lastHubSeq(key)) return;
    // The hub counts from below what we have applied: it restarted and its
    // replay buffer went with it. Adopt its numbering — or every frame from
    // now on would look stale — and ask the transcript for the answer a
    // replay can no longer bring. Only when one is owed: the last word on
    // screen is the person's, or a turn is visibly open.
    lastHubSeqs.set(key, welcome.seq);
    saveHubSeqToStorage(seqStorageKey(key), welcome.seq);
    const list = messagesFor(key);
    const last = list[list.length - 1];
    const owed =
      isPending(key) ||
      hasOpenThinking(key) ||
      (last?.role === BridleRoleTypes.User &&
        last.delivery !== BridleDeliveryStates.Failed);
    if (owed) void recoverFromTranscript(conv);
  }

  /**
   * The person's own message, sent from another tab or device. Shown as
   * delivered — the hub only echoes what it accepted — unless this view is
   * the one that sent it, which the id tells.
   */
  function onUserMessage(
    conv: IBridleConversation,
    e: IBridleUserMessageEvent,
  ) {
    const key = conv.key;
    if (!acceptSeq(key, e.seq)) return;
    if (findMessage(key, e.messageId)) return;
    const attachments = e.attachments?.map((a) => ({
      ...a,
      url:
        a.url ||
        `/api/agent/${encodeURIComponent(conv.agentId)}/attachment/${a.id}`,
    }));
    appendMessage(conv, {
      id: e.messageId,
      role: BridleRoleTypes.User,
      text: e.text.trim(),
      ts: e.ts ?? Date.now(),
      ...(attachments?.length ? { attachments } : {}),
    });
  }

  /**
   * Hold the live channel for a conversation, opening it for the first
   * holder. Every chat showing the conversation holds it for as long as it is
   * mounted, so one unmounting cannot pull the socket from under another
   * (CLEAN-102, research F5). The console makes sure its bearer is not about
   * to expire first: the hub would refuse it a moment later.
   */
  async function acquire(conv: IBridleConversation) {
    const key = conv.key;
    const held = channels.get(key);
    if (held) {
      held.holders++;
      if (held.closeTimer) clearTimeout(held.closeTimer);
      held.closeTimer = undefined;
      return;
    }

    // Registered before the first await, so a second holder arriving while
    // the token is being checked joins this hold instead of opening a socket
    // of its own.
    const hold: IChannelHold = { channel: null, holders: 1 };
    channels.set(key, hold);
    openHere.value[key] = true;
    connection.value[key] = BridleChannelStates.Connecting;
    // Until the hub has said which conversation this is and its newest page
    // is merged, an empty screen is "not known yet", not "empty". Not for an
    // anonymous visitor (the landing preview): the hub mints that identity
    // per connection and there is no history behind it.
    if (
      !history.value[key]?.loaded &&
      (conv.share || useAuthStore().user)
    ) {
      setOpening(key, true);
    }
    if (!conv.share) await useAuthStore().ensureFresh();
    // Released and closed while that was in flight.
    if (channels.get(key) !== hold) return;
    // A signed-in person's conversation never opens a socket without a token:
    // the hub would take it for an anonymous embed, check the origin and
    // answer ORIGIN_NOT_ALLOWED, which hides the real state — the session is
    // gone. Say that instead; the session-ended dialog takes over (CLEAN-178).
    // `user` is the tell: it survives dropToken() precisely so the dialog can
    // name the person. An anonymous visitor (the landing-page preview of a
    // public agent) has no user and takes the hub's public path on purpose.
    const auth = useAuthStore();
    if (!conv.share && !auth.accessToken && auth.user) {
      channels.delete(key);
      connection.value[key] = BridleChannelStates.Offline;
      setOpening(key, false);
      auth.endSession('TOKEN_MISSING');
      return;
    }

    hold.channel = getService().openChannel(
      conv.agentId,
      {
        ...(conv.share
          ? { share: conv.share }
          : { token: () => useAuthStore().accessToken }),
        lastSeq: () => lastHubSeq(key),
      },
      channelEvents(conv),
    );
  }

  /**
   * Let go of the channel. With holders left, nothing at all changes — not
   * the connection state, not `pending`, not the thinking blocks: the
   * conversation is still on someone's screen. The last release closes the
   * socket after a grace delay, so a page-to-page handoff whose unmount runs
   * before the next mount still reuses it. Messages stay either way: they are
   * persisted, the socket is not.
   */
  function release(conv: IBridleConversation) {
    const key = conv.key;
    const held = channels.get(key);
    if (!held) return;
    held.holders = Math.max(0, held.holders - 1);
    if (held.holders > 0 || held.closeTimer) return;
    held.closeTimer = setTimeout(() => {
      if (channels.get(key) !== held || held.holders > 0) return;
      held.channel?.close();
      channels.delete(key);
      connection.value[key] = BridleChannelStates.Offline;
      setOpening(key, false);
      // Without a channel nothing says whether the agent is reachable.
      delete agentOnline.value[key];
      delete agentTools.value[key];
      pending.value[key] = false;
      closeAllTurns(key);
      // The person left this agent: the receipt of its last turn goes too.
      forgetTurn(key);
      delete openHere.value[key];
    }, RELEASE_GRACE_MS);
  }

  // ── Sending ────────────────────────────────────────────────

  function sendMessage(conv: IBridleConversation, text: string) {
    const key = conv.key;
    const trimmed = text.trim();
    const ready = stagedFor(key).filter(
      (a) => a.state === BridleAttachmentStates.Ready && a.remoteId,
    );

    if (!trimmed && !ready.length) return;
    // Refuse rather than silently dropping the file the message is about.
    if (isUploading(key) || hasFailedAttachment(key)) return;
    // The agent's limit is full (CLEAN-224): nothing goes to the socket, so
    // nothing more is counted. The composer does not offer the send while the
    // notice is up; if a caller gets here anyway, the text it has already let
    // go of returns to the field, and the staged files never left.
    if (isLimited(conv)) {
      if (trimmed) drafts.value[key] = restoredDraft(trimmed, draftFor(key));
      return;
    }

    const attachments: IBridleAttachment[] = ready.map((a) => ({
      id: a.remoteId as string,
      name: a.name,
      mimeType: a.mimeType,
      size: a.size,
      kind: a.kind,
      url: `/api/agent/${encodeURIComponent(conv.agentId)}/attachment/${a.remoteId}`,
      readableByAgent: isReadableByAgent(a.kind, a.mimeType),
    }));

    const message: IBridleMessage = {
      id: newMessageId(),
      role: BridleRoleTypes.User,
      text: trimmed,
      ts: Date.now(),
      ...(attachments.length ? { attachments } : {}),
    };
    // In the conversation — and so in localStorage — before anything can
    // fail: what the person sent is never silently gone, only ever visibly
    // not delivered.
    appendMessage(conv, withDelivery(message, { type: 'sent' }));

    // Clear the compose area before the round trip so the person can start
    // typing the next message while the agent thinks. The files are held, not
    // let go, until the hub has answered (see `heldStaged`).
    holdStaged(conv, message.id);
    errors.value[key] = null;
    void transmit(conv, message.id);
  }

  /** Take the staged files out of the composer and keep them for `id`. */
  function holdStaged(conv: IBridleConversation, id: string) {
    const sent = staged.value[conv.key] ?? [];
    staged.value[conv.key] = [];
    attachmentErrors.value[conv.key] = null;
    if (sent.length) heldStaged.set(id, sent);
  }

  /** The hub has the message, or it failed for good: the files are done with. */
  function dropHeld(id: string) {
    const held = heldStaged.get(id);
    if (!held) return;
    for (const entry of held) revoke(entry);
    heldStaged.delete(id);
  }

  /** Everything remembered about one send, once its verdict is in. */
  function forgetSend(id: string) {
    dropHeld(id);
    awaitedBefore.delete(id);
    resendCodes.delete(id);
  }

  /**
   * Put one `sending` message on the wire and see it through to a verdict.
   * Shared by the first send and by `resend`, which is why it takes the id:
   * the wire `clientMessageId` IS the message id, so the hub recognises a
   * repeat and answers `duplicate` instead of handing it to the agent twice.
   */
  function transmit(
    conv: IBridleConversation,
    id: string,
  ): Promise<IBridleSendAck | null> {
    const key = conv.key;
    const message = findMessage(key, id);
    if (!message) return Promise.resolve(null);

    const channel = channels.get(key)?.channel;
    if (!channel || connectionFor(key) !== BridleChannelStates.Connected) {
      // Never emit into a socket that is not there: socket.io would buffer
      // it, and the bubble would claim a send that is not happening.
      settle(conv, id, { type: 'ackRejected', code: FAILURE_OFFLINE });
      return Promise.resolve(null);
    }

    // What the "thinking" line showed before this send claimed it, so a send
    // the limit refuses can put it back (CLEAN-224).
    awaitedBefore.set(id, {
      awaited: isPending(key) || hasOpenThinking(key),
      order: ++sendOrder,
    });
    // The clock of the turn starts here, unless a turn is already running
    // and this message joins it.
    if (!isAnswering(key)) beginTurn(key);
    pending.value[key] = true;
    armWatchdog(conv);
    slowTimers.set(
      id,
      setTimeout(() => {
        slowTimers.delete(id);
        applyDelivery(conv, id, { type: 'tick', elapsedMs: SLOW_MS });
      }, SLOW_MS),
    );

    return channel
      .send(
        message.text || EMPTY_TEXT_PLACEHOLDER,
        message.attachments?.length
          ? message.attachments.map((a) => a.id)
          : undefined,
        id,
      )
      .then((ack) => {
        onAck(conv, id, ack);
        return ack;
      });
  }

  function applyDelivery(
    conv: IBridleConversation,
    id: string,
    event: IDeliveryEvent,
    patch: Partial<IBridleMessage> = {},
  ) {
    const message = findMessage(conv.key, id);
    // Discarded, or the conversation was reset, while the ack was on its way.
    if (!message) return;
    replaceMessage(conv, { ...withDelivery(message, event), ...patch });
  }

  /** A verdict is in: stop the "still sending" timer and record it. */
  function settle(
    conv: IBridleConversation,
    id: string,
    event: IDeliveryEvent,
    patch: Partial<IBridleMessage> = {},
  ) {
    const timer = slowTimers.get(id);
    if (timer) clearTimeout(timer);
    slowTimers.delete(id);
    forgetSend(id);
    applyDelivery(conv, id, event, patch);
  }

  /**
   * The agent's request limit refused the send (CLEAN-224). This is not a
   * failed delivery and must not look like one: the message leaves the
   * conversation — it was never "sent" — its text and files go back into the
   * composer, no red strip and no "Not delivered" line appear, and the
   * limit is recorded so the notice can say when to try again.
   *
   * A RESEND that is refused is the one exception to "back to the composer":
   * that bubble was already in the conversation as not delivered before the
   * person pressed Resend, and the field may hold something else by now. It
   * returns to the state it was in.
   */
  function onRateLimited(
    conv: IBridleConversation,
    id: string,
    ack: IBridleRateLimitedAck,
  ) {
    const key = conv.key;
    const timer = slowTimers.get(id);
    if (timer) clearTimeout(timer);
    slowTimers.delete(id);

    setLimit(conv.agentId, ack.retryAfterMs, ack.window);

    const message = findMessage(key, id);
    const resentAfter = resendCodes.get(id);
    if (message && resentAfter !== undefined) {
      replaceMessage(
        conv,
        withDelivery(message, { type: 'ackRejected', code: resentAfter }),
      );
    } else if (message && queuedSends.has(id)) {
      // It came from the queue (CLEAN-245) and goes back to its front: the
      // field may hold the next message by now, and the wait ends by itself.
      removeMessage(conv, id);
      requeue(conv, queuedSends.get(id) as IQueuedMessage);
    } else if (message) {
      removeMessage(conv, id);
      if (message.text) {
        drafts.value[key] = restoredDraft(message.text, draftFor(key));
      }
      const held = heldStaged.get(id);
      if (held?.length) {
        // Ahead of anything staged since: the order the person attached in.
        staged.value[key] = [...held, ...stagedFor(key)];
        heldStaged.delete(id);
      }
    }

    // The "thinking" line goes back to what it showed before this send. Other
    // sends that went out after this one took their reading while this one
    // was claiming the line, so they inherit its answer.
    const before = awaitedBefore.get(id);
    const awaited = before?.awaited === true;
    if (before) {
      for (const [otherId, other] of awaitedBefore) {
        if (other.order > before.order) {
          awaitedBefore.set(otherId, { awaited, order: other.order });
        }
      }
    }
    forgetSend(id);
    const inFlight = messagesFor(key).some(
      (m) =>
        m.delivery === BridleDeliveryStates.Sending ||
        m.delivery === BridleDeliveryStates.Slow,
    );
    if (!awaited && !inFlight && !hasOpenThinking(key)) {
      pending.value[key] = false;
      disarmWatchdog(key);
    }
  }

  function onAck(conv: IBridleConversation, id: string, ack: IBridleSendAck) {
    const key = conv.key;
    if (isRateLimitedAck(ack)) {
      onRateLimited(conv, id, ack);
      return;
    }
    if (ack.status === 'accepted') {
      // The hub's clock from here on, so the time under the bubble is the
      // same live and after a replay. Display only — order stays with `seq`.
      settle(conv, id, { type: 'ackAccepted' }, { ts: ack.ts });
      return;
    }
    settle(conv, id, { type: 'ackRejected', code: ack.code });
    // No turn will come of a message the agent never got. Leave the shimmer
    // alone if something else is still on its way or visibly in progress.
    const inFlight = messagesFor(key).some(
      (m) =>
        m.delivery === BridleDeliveryStates.Sending ||
        m.delivery === BridleDeliveryStates.Slow,
    );
    if (!inFlight && !hasOpenThinking(key)) {
      pending.value[key] = false;
      disarmWatchdog(key);
    }
  }

  /** Try a message that was not delivered again — same id, text and files. */
  function resend(conv: IBridleConversation, id: string) {
    const message = findMessage(conv.key, id);
    if (message?.delivery !== BridleDeliveryStates.Failed) return;
    // Same gate as a first send (CLEAN-224): the bubble stays as it is.
    if (isLimited(conv)) return;
    errors.value[conv.key] = null;
    resendCodes.set(id, message.failureCode ?? 'UNKNOWN');
    applyDelivery(conv, id, { type: 'resend' });
    void transmit(conv, id);
  }

  /** Drop a message that was not delivered. Anything else is history. */
  function discard(conv: IBridleConversation, id: string) {
    const message = findMessage(conv.key, id);
    if (message?.delivery !== BridleDeliveryStates.Failed) return;
    removeMessage(conv, id);
  }

  function removeMessage(conv: IBridleConversation, id: string) {
    const list = conversations.value[conv.key];
    const index = list?.findIndex((m) => m.id === id) ?? -1;
    if (!list || index === -1) return;
    list.splice(index, 1);
    persist(conv);
  }

  function dismissError(conv: IBridleConversation) {
    errors.value[conv.key] = null;
  }

  // ── What waits for the person (CLEAN-285) ──────────────────
  // The two things the block above the message box offers: an answer to a
  // change the agent holds, and another go at a turn that never finished.
  // The card in the feed shows the same proposal record, so an answer given
  // in either place is the answer in both.

  const isAnsweringProposal = (proposalId: string) =>
    answeringProposals.value[proposalId] === true;
  const proposalRefusalFor = (key: string) =>
    proposalRefusals.value[key] ?? null;

  /**
   * Apply or skip a held change. The card flips at once and goes back if the
   * server refuses; the refusal is kept in the server's own words, to be
   * shown as received. Resolves with whether the answer was taken.
   */
  async function answerProposal(
    conv: IBridleConversation,
    proposalId: string,
    answer: 'apply' | 'skip',
  ): Promise<boolean> {
    const key = conv.key;
    const id = proposalMessageId(proposalId);
    const existing = findMessage(key, id);
    const before = existing?.proposal;
    if (!existing || !before || before.status !== 'pending') return false;
    if (answeringProposals.value[proposalId]) return false;

    answeringProposals.value[proposalId] = true;
    delete proposalRefusals.value[key];
    const generation = accountGeneration;
    const stamp = new Date().toISOString();
    const optimistic = answer === 'apply' ? 'applied' : 'skipped';
    replaceMessage(conv, {
      ...existing,
      proposal: { ...before, status: optimistic, actedAt: stamp },
    });
    try {
      await getService().answerProposal(before.agentId, proposalId, answer);
      return true;
    } catch (err) {
      // Another account signed in meanwhile: there is nothing here to undo.
      if (generation !== accountGeneration) return false;
      // Put the card back only if it still shows what was guessed: the hub's
      // own word on the proposal may have landed in between, and it wins.
      const now = findMessage(key, id);
      if (
        now?.proposal &&
        now.proposal.status === optimistic &&
        now.proposal.actedAt === stamp
      ) {
        replaceMessage(conv, { ...now, proposal: before });
      }
      proposalRefusals.value[key] =
        err instanceof Error && err.message ? err.message : String(err);
      return false;
    } finally {
      delete answeringProposals.value[proposalId];
    }
  }

  function dismissProposalRefusal(conv: IBridleConversation) {
    delete proposalRefusals.value[conv.key];
  }

  /**
   * The turn was not finished: send the person's last message once more,
   * with the files it carried, as a new message. Nothing is retyped. False
   * when there is nothing to send again, or it cannot go now.
   */
  function retryTurn(conv: IBridleConversation): boolean {
    const key = conv.key;
    if (isLimited(conv) || isAnswering(key)) return false;
    const messages = messagesFor(key);
    let last: IBridleMessage | null = null;
    for (let i = messages.length - 1; i >= 0; i--) {
      const m = messages[i];
      if (m && m.role === BridleRoleTypes.User) {
        last = m;
        break;
      }
    }
    if (!last) return false;
    const again: IBridleMessage = {
      id: newMessageId(),
      role: BridleRoleTypes.User,
      text: last.text,
      ts: Date.now(),
      ...(last.attachments?.length ? { attachments: last.attachments } : {}),
    };
    errors.value[key] = null;
    appendMessage(conv, withDelivery(again, { type: 'sent' }));
    void transmit(conv, again.id);
    return true;
  }

  function reset(conv: IBridleConversation) {
    clearStaged(conv);
    for (const m of messagesFor(conv.key)) {
      const timer = slowTimers.get(m.id);
      if (timer) clearTimeout(timer);
      slowTimers.delete(m.id);
      forgetSend(m.id);
    }
    delete conversations.value[conv.key];
    delete pending.value[conv.key];
    delete errors.value[conv.key];
    delete drafts.value[conv.key];
    delete thinking.value[conv.key];
    closedTurns.delete(conv.key);
    forgetTurn(conv.key);
    // `lastHubSeqs` stays: the hub keeps counting, and frames of the
    // conversation just cleared must not be replayed into the new one.
    nextSeqs.delete(conv.key);
    disarmWatchdog(conv.key);
    clearConversationFromStorage(conversationStorageKey(conv.key));
  }

  // ── An agent this account does not reach (CLEAN-231) ───────

  const isUnreachable = (agentId: string) => unreachable.value[agentId] === true;

  /** The host has acted on the mark; a later visit starts clean. */
  function clearUnreachable(agentId: string) {
    delete unreachable.value[agentId];
  }

  /**
   * The hub answered `AGENT_NOT_FOUND` for a console conversation: let go of
   * everything this store holds of it. The socket is closed for good (the
   * hub would refuse it again), the record is emptied together with the copy
   * the browser keeps, since it is a conversation with an agent this account
   * may not read any more, and the agent is marked for the page to act on.
   * A share-link conversation never comes here: it has no account, and its
   * dead link is `shareRevoked`'s story.
   */
  function dropUnreachable(conv: IBridleConversation) {
    const key = conv.key;
    const held = channels.get(key);
    if (held) {
      if (held.closeTimer) clearTimeout(held.closeTimer);
      held.channel?.close();
      channels.delete(key);
    }
    delete openHere.value[key];
    // Messages, pending, notice, draft, thinking, staged files, timers and
    // the stored copy.
    reset(conv);
    // What waited was written to an agent this account no longer reaches.
    setQueue(conv, []);
    queueLoaded.delete(key);
    delete queueFolded.value[key];
    clearConversationFromStorage(seqStorageKey(key));
    delete hydrated.value[key];
    delete history.value[key];
    delete agentOnline.value[key];
    delete agentTools.value[key];
    delete attachmentErrors.value[key];
    delete resetting.value[key];
    connection.value[key] = BridleChannelStates.Offline;
    lastHubSeqs.delete(key);
    hubClientIds.delete(key);
    authRetried.delete(key);
    historyLoading.delete(key);
    setOpening(key, false);
    clearLimit(conv.agentId);
    unreachable.value[conv.agentId] = true;
  }

  // ── Account change (CLEAN-231) ─────────────────────────────

  /**
   * Whoever was signed in is not any more: let go of everything this store
   * holds for them. Live channels are closed, every timer is stopped and
   * every map is emptied, so the next account starts from what the server
   * says and nothing else. The ONE way this store is emptied for an account
   * change (docs/state.md); the stored copies stay where they are, under
   * their owner's id.
   */
  function resetForAccount() {
    accountGeneration += 1;
    for (const held of channels.values()) {
      if (held.closeTimer) clearTimeout(held.closeTimer);
      held.channel?.close();
    }
    channels.clear();
    for (const timer of watchdogs.values()) clearTimeout(timer);
    watchdogs.clear();
    for (const timer of slowTimers.values()) clearTimeout(timer);
    slowTimers.clear();
    for (const timer of limitTimers.values()) clearTimeout(timer);
    limitTimers.clear();
    for (const timer of limitRechecks.values()) clearTimeout(timer);
    limitRechecks.clear();
    for (const timer of openingTimers.values()) clearTimeout(timer);
    openingTimers.clear();
    opening.value = {};
    // Object URLs of files picked or on their way would otherwise leak.
    for (const list of Object.values(staged.value)) list.forEach(revoke);
    for (const list of heldStaged.values()) list.forEach(revoke);
    heldStaged.clear();

    conversations.value = {};
    hydrated.value = {};
    history.value = {};
    thinking.value = {};
    pending.value = {};
    errors.value = {};
    drafts.value = {};
    // What was still waiting to be written goes under the account that typed
    // it (the writer holds the storage key from then); what is in storage
    // stays there, and nothing of it is shown to the next account.
    draftWriter.flush();
    composing.value = {};
    composingLoaded.clear();
    turnStartedAt.value = {};
    tookTurn.value = {};
    lookingUp.value = {};
    lastFrameAt.clear();
    blocksBeforeTurn.clear();
    openHere.value = {};
    answeringProposals.value = {};
    proposalRefusals.value = {};
    // In memory only: the stored queues stay under their owner's id.
    queues.value = {};
    queueFolded.value = {};
    queueLoaded.clear();
    draining.clear();
    queuedSends.clear();
    staged.value = {};
    attachmentErrors.value = {};
    epochs.value = {};
    agentOnline.value = {};
    agentTools.value = {};
    limits.value = {};
    connection.value = {};
    resetting.value = {};
    shareRevoked.value = {};
    unreachable.value = {};

    nextSeqs.clear();
    lastHubSeqs.clear();
    hubClientIds.clear();
    closedTurns.clear();
    authRetried.clear();
    historyLoading.clear();
    awaitedBefore.clear();
    resendCodes.clear();
  }

  // ── New chat (CLEAN-136) ───────────────────────────────────

  /**
   * The conversation was reset on the server: empty this browser's record of
   * it. The ONE way a screen becomes empty — the view that asked and every
   * other view of the conversation both come through here, so they cannot
   * disagree about what a reset leaves behind.
   */
  function applyReset(conv: IBridleConversation) {
    const key = conv.key;
    reset(conv);
    // The server's conversation is empty now, and known to be: nothing to
    // load, nothing older to page to.
    history.value[key] = {
      loaded: true,
      cursor: null,
      hasMore: false,
      loadingOlder: false,
      tailTs: 0,
    };
    setOpening(key, false);
    // Before the composer is mounted again: a new conversation starts with an
    // empty box, and the old one's unsent text does not follow it.
    clearComposing(key);
    epochs.value[key] = epochFor(key) + 1;
  }

  /** Whether the hub has said anything about this conversation's agent yet. */
  function agentOnlineFor(key: string): boolean | undefined {
    return agentOnline.value[key];
  }

  /** The agent's tool servers, as the hub last said (CLEAN-245); null: nothing to say. */
  function toolsFor(key: string): 'connecting' | 'limited' | null {
    return agentTools.value[key] ?? null;
  }

  /**
   * Why "New chat" is unavailable for this conversation, or null when it is
   * available. `hubClientIds` is a plain map, but it is written on `welcome`
   * and the hub's `agent_status` follows at once — so the reactive
   * `agentOnline` read below re-evaluates this right after it changes.
   */
  function newChatBlock(key: string): NewChatBlocks | null {
    const list = messagesFor(key);
    return resolveNewChatBlock({
      resetting: isResetting(key),
      messageCount: list.length,
      connected: connectionFor(key) === BridleChannelStates.Connected,
      agentOnline: agentOnline.value[key],
      hasClientId: hubClientIds.has(key),
      answering: isAnswering(key),
    });
  }

  /**
   * A turn is open: a message is on its way to the agent, or the agent is
   * thinking, or its answer is still being written. What "New chat" waits for
   * and what the queue waits for (CLEAN-245) are the same thing.
   */
  function isAnswering(key: string): boolean {
    return (
      isPending(key) ||
      hasOpenThinking(key) ||
      messagesFor(key).some((m) => m.streaming === true)
    );
  }

  // ── Queue (CLEAN-245) ──────────────────────────────────────

  const queueFor = (key: string): IQueuedMessage[] => queues.value[key] ?? [];
  const isQueueFolded = (key: string) => queueFolded.value[key] === true;

  function setQueueFolded(key: string, folded: boolean) {
    queueFolded.value[key] = folded;
  }

  /** Everything `canTake` and `held` ask about, for one conversation. */
  function queueStateFor(
    conv: IBridleConversation,
    agentState: QueueAgentStates,
  ): IQueueState {
    const key = conv.key;
    return {
      chatConnected: connectionFor(key) === BridleChannelStates.Connected,
      agentOnline: agentOnline.value[key] === true,
      agentState,
      tools: toolsFor(key),
      answering: isAnswering(key),
      limitWaiting: isLimited(conv),
    };
  }

  /** Read the stored queue into the record, and start mirroring other tabs. */
  function loadQueue(conv: IBridleConversation) {
    const key = conv.key;
    if (queueLoaded.has(key)) return;
    const stored = loadQueueFromStorage(queueStorageKey(key));
    // Nobody to read it for yet (CLEAN-231): asked again once there is.
    if (stored === null) return;
    queueLoaded.add(key);
    queues.value[key] = stored;
    if (queueMirrored || typeof window.addEventListener !== 'function') return;
    queueMirrored = true;
    // Another tab of this person changed a queue: show the same list.
    window.addEventListener('storage', (e: StorageEvent) => {
      if (!e.key) return;
      for (const loaded of queueLoaded) {
        if (queueStorageKey(loaded) === e.key) {
          queues.value[loaded] = parseQueue(e.newValue);
        }
      }
    });
  }

  function setQueue(conv: IBridleConversation, queue: IQueuedMessage[]) {
    if (queue === queues.value[conv.key]) return;
    if (!queue.length && !queueFor(conv.key).length) return;
    queues.value[conv.key] = queue;
    saveQueueToStorage(queueStorageKey(conv.key), queue);
  }

  /** The queue as storage has it now: another tab may have sent from it. */
  function freshQueue(conv: IBridleConversation): IQueuedMessage[] {
    const stored = loadQueueFromStorage(queueStorageKey(conv.key));
    if (stored) queues.value[conv.key] = stored;
    return queueFor(conv.key);
  }

  /** A queued message that was not taken goes back to the front, as it was or marked. */
  function requeue(
    conv: IBridleConversation,
    entry: IQueuedMessage,
    blocked?: IQueuedMessage['blocked'],
  ) {
    setQueue(conv, [
      blocked ? { ...entry, blocked } : entry,
      ...remove(freshQueue(conv), entry.id),
    ]);
  }

  /**
   * What Send does. The message goes out when the agent can take it and
   * nothing waits; otherwise it joins the queue, with its uploaded files,
   * and the composer is free again. With three already waiting nothing
   * happens to it (`full`) and the caller keeps the text. `ignored` is the
   * refusal `sendMessage` makes: nothing to send, a file not ready, or the
   * request limit waiting — that wait is the limit notice's story, and
   * nothing is queued under it.
   */
  function submit(
    conv: IBridleConversation,
    text: string,
    agentState: QueueAgentStates,
  ): QueueSubmitResults {
    const key = conv.key;
    const trimmed = text.trim();
    const ready = stagedFor(key).filter(
      (a) => a.state === BridleAttachmentStates.Ready && a.remoteId,
    );
    if (!trimmed && !ready.length) return 'ignored';
    if (isUploading(key) || hasFailedAttachment(key)) return 'ignored';
    if (isLimited(conv)) return 'ignored';

    const queue = queueFor(key);
    const outcome = submitOutcome(
      queue,
      canTake(queueStateFor(conv, agentState)),
    );
    if (outcome === 'full') return 'full';
    if (outcome === 'send') {
      sendMessage(conv, trimmed);
      return 'sent';
    }
    setQueue(conv, [
      ...queue,
      {
        id: newMessageId(),
        text: trimmed,
        attachments: ready.map((a) => ({
          remoteId: a.remoteId as string,
          name: a.name,
          size: a.size,
          kind: a.kind,
          mimeType: a.mimeType,
        })),
        queuedAt: Date.now(),
      },
    ]);
    clearStaged(conv);
    return 'queued';
  }

  /**
   * Send the first queued message that can be sent, if the agent can take
   * one now and nothing holds the queue. One per call and one per turn: the
   * message it sends opens a turn, and the chat calls again when that
   * closes. The list is read again under the lock — another tab may have
   * sent from it — and the entry leaves it before it is sent.
   */
  async function drain(conv: IBridleConversation, agentState: QueueAgentStates) {
    const key = conv.key;
    if (draining.has(key)) return;
    draining.add(key);
    const generation = accountGeneration;
    try {
      await withQueueLock(`bridle-queue:${queueStorageKey(key) ?? key}`, async () => {
        // More than one round only past a message the hub would not take
        // (a file it can no longer read): that one opened no turn.
        for (;;) {
          if (generation !== accountGeneration) return;
          const queue = freshQueue(conv);
          const state = queueStateFor(conv, agentState);
          if (!canTake(state) || queueHeld(queue, state, Date.now())) return;
          const next = nextToSend(queue);
          if (!next) return;
          setQueue(conv, remove(queue, next.id));
          // The lock is kept until the hub answered: by then the other tab
          // has been told of the message and sees the turn it opened.
          if ((await sendQueued(conv, next)) !== 'ATTACHMENT_FAILED') return;
        }
      });
    } finally {
      if (generation === accountGeneration) draining.delete(key);
    }
  }

  /**
   * One queued message becomes an ordinary outgoing one: same id on the
   * bubble and the wire. Its files are on the server already. A file the hub
   * can no longer read sends the message back to the queue, marked, to be
   * edited or removed — the rest drains past it. Resolves with the code the
   * hub refused it with, or null.
   */
  async function sendQueued(
    conv: IBridleConversation,
    entry: IQueuedMessage,
  ): Promise<string | null> {
    const key = conv.key;
    // Already in the conversation: another tab sent it.
    if (findMessage(key, entry.id)) return null;
    const attachments: IBridleAttachment[] = entry.attachments.map((a) => ({
      id: a.remoteId,
      name: a.name,
      mimeType: a.mimeType,
      size: a.size,
      kind: a.kind as BridleAttachmentKinds,
      url: `/api/agent/${encodeURIComponent(conv.agentId)}/attachment/${a.remoteId}`,
      readableByAgent: isReadableByAgent(
        a.kind as BridleAttachmentKinds,
        a.mimeType,
      ),
    }));
    appendMessage(
      conv,
      withDelivery(
        {
          id: entry.id,
          role: BridleRoleTypes.User,
          text: entry.text,
          ts: Date.now(),
          ...(attachments.length ? { attachments } : {}),
        },
        { type: 'sent' },
      ),
    );
    errors.value[key] = null;
    queuedSends.set(entry.id, entry);
    const ack = await transmit(conv, entry.id);
    queuedSends.delete(entry.id);
    if (!ack || isRateLimitedAck(ack) || ack.status === 'accepted') return null;
    if (ack.code === 'ATTACHMENT_FAILED') {
      removeMessage(conv, entry.id);
      requeue(conv, entry, { code: ack.code });
    }
    return ack.code;
  }

  /** Put the queued message at `from` where `to` is. */
  function moveQueued(conv: IBridleConversation, from: number, to: number) {
    setQueue(conv, move(queueFor(conv.key), from, to));
  }

  /** Drop a queued message; its files stay on the server, unreferenced. */
  function removeQueued(conv: IBridleConversation, id: string) {
    setQueue(conv, remove(queueFor(conv.key), id));
  }

  /**
   * Take a queued message back for editing: it leaves the queue, its files
   * become the staged ones (replacing what was staged), and its text is
   * returned for the composer. Whether the composer may be overwritten is
   * the caller's question to the person, asked before this.
   */
  function editQueued(conv: IBridleConversation, id: string): string | null {
    const entry = queueFor(conv.key).find((e) => e.id === id);
    if (!entry) return null;
    setQueue(conv, remove(queueFor(conv.key), id));
    clearStaged(conv);
    staged.value[conv.key] = entry.attachments.map(stagedFromQueued);
    return entry.text;
  }

  function clearQueue(conv: IBridleConversation) {
    setQueue(conv, []);
  }

  /** "Send now" on messages written a while ago: they wait like new ones again. */
  function resumeQueue(conv: IBridleConversation) {
    setQueue(conv, refresh(queueFor(conv.key), Date.now()));
  }

  /**
   * Close the current conversation and start an empty one. Either it really
   * happened on the server — then the record is emptied — or the conversation
   * stays exactly as it is and a notice says the new chat did not start. The
   * button's own rule (`newChatBlock`) is a convenience; the server refuses
   * the same cases on its own and that answer is the one acted on.
   */
  async function startNewChat(conv: IBridleConversation) {
    const key = conv.key;
    const channel = hubClientIds.get(key);
    if (!channel || isResetting(key)) return;

    resetting.value[key] = true;
    errors.value[key] = null;
    const epoch = epochFor(key);
    const generation = accountGeneration;
    try {
      await getService().archiveTranscript(conv.agentId, channel, conv.share);
      // The account changed meanwhile: this conversation is not on screen
      // any more and its record is gone (CLEAN-231).
      if (generation !== accountGeneration) return;
      // The hub's `conversation_reset` frame usually lands before this
      // answer and has done the work; emptying twice could take a message
      // sent in between with it.
      if (epochFor(key) === epoch) applyReset(conv);
      trackEvent('chat_started'); // spec 047; a no-op with analytics off
    } catch (err) {
      if (generation !== accountGeneration) return;
      const response = (
        err as { response?: { status?: number; data?: unknown } } | null
      )?.response;
      // A dead share link is the share page's story: its interceptor has
      // already switched to the invalid-link state on this same 403.
      if (conv.share && response?.status === 403) return;
      const body = response?.data as
        | { code?: unknown; data?: { code?: unknown } }
        | undefined;
      const code = body?.code ?? body?.data?.code;
      errors.value[key] = {
        key: newChatFailureKey(typeof code === 'string' ? code : undefined),
      };
    } finally {
      if (generation === accountGeneration) delete resetting.value[key];
    }
  }

  return {
    openSource,
    rateSource,
    conversations,
    messagesFor,
    isPending,
    errorFor,
    dismissError,
    draftFor,
    clearDraft,
    loadComposing,
    setComposing,
    flushComposing,
    clearComposing,
    hasComposing,
    primeComposing,
    turnFactsFor,
    seedTurnStart,
    isOpenHere,
    answerProposal,
    isAnsweringProposal,
    proposalRefusalFor,
    dismissProposalRefusal,
    retryTurn,
    hydrate,
    sendMessage,
    resend,
    discard,
    reset,
    resetForAccount,
    // request limit (CLEAN-224)
    limits,
    limitFor,
    isLimited,
    // live channel
    acquire,
    release,
    connectionFor,
    thinkingFor,
    hasOpenThinking,
    isShareRevoked,
    isUnreachable,
    clearUnreachable,
    // attachments
    stagedFor,
    attachmentErrorFor,
    isUploading,
    hasFailedAttachment,
    canSend,
    stageFiles,
    removeStaged,
    retryStaged,
    clearStaged,
    dismissAttachmentError,
    fetchAttachment,
    // history
    hasOlder,
    isLoadingOlder,
    isOpening,
    loadOlder,
    // agent state off the hub
    agentOnlineFor,
    toolsFor,
    isAnswering,
    // queue (CLEAN-245)
    queueFor,
    isQueueFolded,
    setQueueFolded,
    queueStateFor,
    submit,
    drain,
    moveQueued,
    removeQueued,
    editQueued,
    clearQueue,
    resumeQueue,
    // new chat
    newChatBlock,
    startNewChat,
    isResetting,
    epochFor,
  };
});

// ── Queue (CLEAN-245) ────────────────────────────────────────
// What the person wrote while the agent could not take it. The rules are in
// `#bridle/utils/queue`; the store keeps the list, mirrors it in storage
// under its owner (a reload or a second tab shows the same one) and sends.

/** What the page hosting the chat says about the agent; null when it runs. */
export type QueueAgentStates = IQueueState['agentState'];
export type QueueSubmitResults = 'sent' | 'queued' | 'full' | 'ignored';

/** The stored queue, or null when there is nobody to keep one for. */
function loadQueueFromStorage(storageKey: string | null): IQueuedMessage[] | null {
  if (typeof window === 'undefined' || !storageKey) return null;
  try {
    return parseQueue(window.localStorage.getItem(storageKey));
  } catch (err) {
    console.warn('[bridle] failed to load queue', err);
    return null;
  }
}

function saveQueueToStorage(
  storageKey: string | null,
  queue: IQueuedMessage[],
): void {
  if (typeof window === 'undefined' || !storageKey) return;
  try {
    if (!queue.length) {
      window.localStorage.removeItem(storageKey);
      return;
    }
    window.localStorage.setItem(storageKey, JSON.stringify(queue));
  } catch (err) {
    // Quota exceeded or storage disabled — the queue still works for this
    // session; it just will not survive a reload.
    console.warn('[bridle] failed to persist queue', err);
  }
}

/**
 * Run `task` as the one tab that sends from a conversation's queue. Two tabs
 * show the same list; without this both would send its first row. A tab that
 * does not get the lock does nothing: the other one is sending. (The hub
 * drops a repeated `clientMessageId` anyway — this keeps the second tab from
 * showing a bubble for it.)
 */
async function withQueueLock(
  name: string,
  task: () => Promise<void>,
): Promise<void> {
  const locks = typeof navigator === 'undefined' ? undefined : navigator.locks;
  if (!locks) return task();
  await locks.request(name, { ifAvailable: true }, async (lock) => {
    if (lock) await task();
  });
}

/** A staged chip for a file the server already holds and this tab has no bytes of. */
function stagedFromQueued(
  a: IQueuedMessage['attachments'][number],
): IBridleStagedAttachment {
  return {
    localId: newMessageId(),
    file: new File([], a.name, { type: a.mimeType }),
    name: a.name,
    size: a.size,
    mimeType: a.mimeType,
    kind: a.kind as BridleAttachmentKinds,
    previewUrl: null,
    state: BridleAttachmentStates.Ready,
    progress: 100,
    remoteId: a.remoteId,
    error: null,
  };
}

/** Membership test hoisted out of the hot path in `stageFiles`. */
const ALLOWED_SET = new Set<string>([
  ...IMAGE_MIME_TYPES,
  ...TEXT_MIME_TYPES,
  ...BINARY_MIME_TYPES,
]);
