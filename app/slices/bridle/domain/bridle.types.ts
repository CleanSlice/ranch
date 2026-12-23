// Domain types for the bridle slice — the live agent chat. Envelope-free; the
// data layer maps the SDK response onto these and the store owns the reactive
// conversation state.

export enum BridleRoleTypes {
  User = 'user',
  Agent = 'agent',
}

/**
 * How an attachment reaches the agent. The distinction is visible to the
 * person: only `image` and `text` contents actually reach the model, so a
 * `binary` chip says the agent will see the file's name but not what is
 * inside it rather than letting them find out from a confused reply.
 */
export enum BridleAttachmentKinds {
  Image = 'image',
  Text = 'text',
  Binary = 'binary',
}

/** A stored attachment carried by a sent message. Metadata only, never bytes. */
export interface IBridleAttachment {
  id: string;
  name: string;
  mimeType: string;
  size: number;
  kind: BridleAttachmentKinds;
  /** Path on the authenticated download route — never a storage URL. */
  url: string;
  readableByAgent: boolean;
}

/** Lifecycle of a file between being picked and being sendable. */
export enum BridleAttachmentStates {
  Uploading = 'uploading',
  Ready = 'ready',
  Failed = 'failed',
}

/**
 * A file chosen but not yet sent. Lives only in the compose area — it holds a
 * `File` handle and an object URL, so it is never serialized and `previewUrl`
 * must be revoked when the draft is dropped.
 */
export interface IBridleStagedAttachment {
  /** Client-minted; identifies the chip before the server knows the file. */
  localId: string;
  file: File;
  name: string;
  size: number;
  mimeType: string;
  kind: BridleAttachmentKinds;
  previewUrl: string | null;
  state: BridleAttachmentStates;
  progress: number;
  /** Server id once uploaded — this is what the send call transmits. */
  remoteId: string | null;
  /** Translation key plus params, never an assembled sentence. */
  error: IBridleAttachmentError | null;
}

/**
 * Something to tell the person, kept translatable until it reaches the
 * template: a key plus named params, never an assembled sentence (docs/i18n.md).
 */
export interface IBridleNotice {
  key: string;
  params?: Record<string, string | number>;
}

/** A rejection or failure of one attachment. Same shape, named for its place. */
export type IBridleAttachmentError = IBridleNotice;

/**
 * Where one of the person's own messages stands on its way to the agent
 * (CLEAN-102). `sending` until the hub acknowledges it, `slow` once that has
 * taken long enough to say so, `failed` when the hub refused it or never
 * answered. Transitions live in `utils/delivery.ts`.
 */
export enum BridleDeliveryStates {
  Sending = 'sending',
  Slow = 'slow',
  Delivered = 'delivered',
  Failed = 'failed',
}

/**
 * The hub's answer to one `message` emit — see
 * specs/015-chat-message-reliability/contracts/bridle-socket.md. `accepted`
 * means handed to the agent's socket; `duplicate` marks a resend of an id the
 * hub had already accepted (it was not forwarded twice). `code` is one of the
 * hub's (`AGENT_OFFLINE`, `ATTACHMENT_FAILED`, `SHARE_REJECTED`, `EMPTY`) or
 * the client's own `TIMEOUT` / `OFFLINE`.
 *
 * `RATE_LIMITED` (CLEAN-224) is a refusal of its own kind: the agent's request
 * limit is full, the message was not forwarded and nothing was echoed to the
 * person's other views. It says how long to wait and which window set the
 * wait — see specs/030-agent-request-limits/contracts/bridle-protocol.md.
 */
export type IBridleSendAck =
  | { status: 'accepted'; messageId: string; ts: number; duplicate?: true }
  | IBridleRateLimitedAck
  | { status: 'rejected'; code: string; message?: string };

/**
 * The windows a request limit is counted in. `visitor`: the day of this
 * visitor without an account is used up (RANCH-55) — theirs, not the
 * agent's; other visitors still get in. Never announced, only refused.
 */
export type BridleLimitWindows = 'minute' | 'hour' | 'day' | 'visitor';

/** The hub's code for a send refused by the agent's request limit. */
export const BRIDLE_RATE_LIMITED = 'RATE_LIMITED';

export interface IBridleRateLimitedAck {
  status: 'rejected';
  code: typeof BRIDLE_RATE_LIMITED;
  /** Milliseconds until a request will be accepted. Always > 0. */
  retryAfterMs: number;
  window: BridleLimitWindows;
}

/**
 * `agent_limit` (CLEAN-224): a limit of the agent is full and will stay so
 * for a while, or room was made earlier than announced. Sent to every socket
 * of the agent — on connect, when an hour or day window fills, when limits
 * change. Never for a minute window, never when a window frees by time
 * passing: the client counts down by itself. State, not history — no `seq`.
 */
export type IBridleAgentLimitEvent =
  | { limited: true; retryAfterMs: number; window: BridleLimitWindows }
  | { limited: false };

/**
 * A full request limit of one agent, as this browser holds it. `until` is on
 * the `performance.now()` scale, so a wrong wall clock or a tab that slept in
 * the background cannot stretch or shrink the wait.
 */
export interface IBridleLimit {
  until: number;
  window: BridleLimitWindows;
}

export interface IBridleMessage {
  /**
   * The person's message: the UUID minted at send, which is also the
   * `clientMessageId` on the wire — one id end to end, so a resend is
   * recognisable. Agent message: the wire `messageId`.
   */
  id: string;
  role: BridleRoleTypes;
  text: string;
  /**
   * Display only. The person's message shows its local send time until the
   * ack brings the hub's; agent messages carry the agent's clock. Two clocks
   * — which is why nothing is ever ordered by it.
   */
  ts: number;
  /**
   * Arrival order within the conversation, assigned by the store on append.
   * The only ordering key. Optional because conversations persisted before
   * CLEAN-102 lack it — `hydrate` numbers those in stored order.
   */
  seq?: number;
  /**
   * The person's messages only. Absent means delivered: legacy and
   * echoed-from-another-view messages never had anything else to say.
   */
  delivery?: BridleDeliveryStates;
  /** Why a `failed` message failed — picks the wording under the bubble. */
  failureCode?: string;
  /**
   * Present on messages sent with attachments. Optional so conversations
   * persisted before this feature still hydrate unchanged.
   */
  attachments?: IBridleAttachment[];
  /**
   * True while the agent is still adding to this bubble. Session-only: it is
   * stripped before persisting, so a reload never shows a bubble stuck
   * "in progress" for an answer that finished long ago.
   */
  streaming?: boolean;
  /**
   * True on a message that came from the browser's stored copy rather than
   * from this session's frames or the server's transcript (CLEAN-136).
   * Session-only, stripped before persisting: it is what lets the history
   * load tell "not saved yet" from "belonged to a conversation that was
   * closed while this browser was away".
   */
  cached?: boolean;
  /**
   * Present on the bubble that carries a file change proposal card
   * (CLEAN-112); such a bubble has no text of its own.
   */
  proposal?: IBridleProposalSnapshot;
  /**
   * What the answer drew on (CLEAN-138), in citation order: `sources[i]` is
   * what the `[^i+1]` chip in `text` points at. Arrives on the `sources`
   * frame after the bubble is complete, or with the transcript; absent means
   * the answer cited nothing. Persisted with the conversation like
   * `attachments`.
   */
  sources?: IBridleSource[];
  /**
   * Narration the agent wrote before calling a tool (CLEAN-189). Only on a
   * message straight from the transcript, and only until the history load
   * folds it into a thinking block — the flow never shows it as a bubble,
   * and nothing with it is ever persisted.
   */
  interim?: true;
  /** From the transcript: a scheduled job's prompt, which nobody typed (RANCH-105). */
  scheduled?: true;
}

// ── Sources (what an answer drew on) ───────────────────────────
// Mirrors SourceEntryDto in api/src/slices/chat/dtos/sourceEntry.dto.ts.

export const BridleSourceKinds = {
  /** An entry of one of our knowledge bases. */
  Knowledge: 'knowledge',
  /** A page on the open web the agent looked up. */
  Web: 'web',
} as const;
export type BridleSourceKinds =
  (typeof BridleSourceKinds)[keyof typeof BridleSourceKinds];

/**
 * One source as the reader sees it, addressed by its message and `n`. The
 * API never sends the knowledge source's id or where it is stored; a
 * knowledge document is opened through the citation itself.
 */
export interface IBridleSource {
  /** Citation number inside the message, 1-based and dense. */
  n: number;
  kind: BridleSourceKinds;
  /** Source name, or page title (readable address when it had none). Shown as received. */
  name: string;
  /** Web only; always http(s). */
  url?: string;
  /** Knowledge only: the base the document belongs to. */
  knowledgeName?: string | null;
  /** Knowledge: the base lets readers open documents and the source still
   * exists. Web: the address is a web address. Decided by the API when served. */
  canOpen: boolean;
  /** Knowledge only: this reader's own current rating. */
  myRating?: 1 | -1;
}

/** The bytes behind a cited knowledge document, with the name the API gave them. */
export interface IBridleSourceDocument {
  blob: Blob;
  filename: string | null;
}

/** The `sources` frame: one bubble's corrected text and its list. */
export interface IBridleSourcesFrame {
  messageId: string;
  text: string;
  sources: IBridleSource[];
  ts: number | null;
  seq?: number;
}

// ── Thinking (live reasoning steps) ────────────────────────────
// Mirrors the wire contract in api/src/slices/bridle/domain/bridle.types.ts.

export enum BridleThinkingStepStates {
  Active = 'active',
  Done = 'done',
}

/** One published unit of agent work inside a thinking timeline. */
export interface IBridleThinkingStep {
  /** Stable per step — the `done` update reuses the `active` event's id. */
  id: string;
  /** Visitor-safe step name, e.g. "Searching the knowledge base". */
  label: string;
  /** Optional visitor-safe reasoning prose (markdown). */
  detail?: string;
  state: BridleThinkingStepStates;
}

/**
 * Hub → browser: a step update (`step` set) or the end of a turn (`done`,
 * no step). `turnId` groups every step of one agent turn.
 */
export interface IBridleThinkingEvent {
  turnId: string;
  step?: IBridleThinkingStep;
  done?: boolean;
  ts: number;
  /** Hub sequence of the frame — see `IBridleReply.seq`. */
  seq?: number;
}

export enum BridleThinkingBlockStates {
  Thinking = 'thinking',
  Done = 'done',
}

/**
 * One SEGMENT of a turn's thinking timeline. A turn may produce several: a
 * segment seals as soon as agent text lands below it, and the next step opens
 * a fresh one under that message — so the current activity always renders at
 * the bottom of the flow. Session-only, never persisted.
 */
export interface IBridleThinkingBlock {
  turnId: string;
  /** Segment ordinal within the turn — with `turnId` forms the render key. */
  seg: number;
  steps: IBridleThinkingStep[];
  state: BridleThinkingBlockStates;
  /** When the segment opened, agent-clock. Informational — never ordered by. */
  ts: number;
  /** Where the block sits in the flow: the conversation's arrival sequence. */
  seq?: number;
}

// ── Live channel ────────────────────────────────────────────────

export enum BridleChannelStates {
  Connecting = 'connecting',
  Connected = 'connected',
  Offline = 'offline',
}

/**
 * How a channel authenticates. Exactly one of the two: the console reads its
 * in-memory bearer on every (re)connect so a renewed token is what travels;
 * the share page sends the visitor's pair and NO bearer — an owner opening
 * their own link must chat as a visitor, the way the HTTP calls already do.
 *
 * `lastSeq` rides along on the same handshake and is a getter for the same
 * reason the token is: a reconnect must report the highest hub `seq` applied
 * by then, so the hub replays exactly what the gap swallowed.
 */
export interface IBridleChannelAuth {
  token?: () => string | null;
  share?: IBridleShareContext;
  lastSeq?: () => number;
}

/**
 * The hub's greeting. `clientId` is the chat identity the hub resolved for
 * this socket — and the name of the transcript channel the agent writes this
 * conversation to. `seq` is the hub's current sequence for the identity; one
 * lower than ours means the hub restarted and has nothing to replay.
 */
export interface IBridleWelcome {
  clientId: string | null;
  seq: number | null;
}

/**
 * The person's own message, echoed by the hub to their OTHER open views so a
 * second tab shows the question and not only the answer.
 */
export interface IBridleUserMessageEvent {
  messageId: string;
  text: string;
  ts: number | null;
  attachments?: IBridleAttachment[];
  seq?: number;
}

/** What a live channel reports back. Every callback is optional-free on
 *  purpose: the store owns all of the state these touch. */
export interface IBridleChannelEvents {
  onConnected(): void;
  onDisconnected(): void;
  onWelcome(welcome: IBridleWelcome): void;
  /** The hub is about to drop the socket, and says why (`TOKEN_EXPIRED`,
   *  `SHARE_LINK_INVALID`, …). */
  onRejected(code: string): void;
  /** A message the hub could not deliver; the socket stays up. `message` is
   *  what the hub said, as received, or null when it said nothing. */
  onMessageError(message: string | null, seq?: number): void;
  /** The agent started a turn. */
  onTyping(seq?: number): void;
  onThinking(event: IBridleThinkingEvent): void;
  /** `text` is the whole answer so far, not a delta; `done` on the last frame. */
  onStream(reply: IBridleReply, done: boolean): void;
  /** A complete agent message in one piece. */
  onMessage(reply: IBridleReply): void;
  /** One bubble's sources (CLEAN-138), after its `stream_end` or `message`. */
  onSources(frame: IBridleSourcesFrame): void;
  /** Sent from another view of the same identity. */
  onUserMessage(message: IBridleUserMessageEvent): void;
  /** An agent proposed a file change (CLEAN-112); shown read-only here. */
  onProposal(proposal: IBridleProposalSnapshot, seq?: number): void;
  /** A proposal left `pending` — from the admin card, the editor or the agent. */
  onProposalUpdate(update: IBridleProposalUpdate, seq?: number): void;
  /**
   * The conversation was reset — from this view, another tab, another device
   * or the other console (CLEAN-136). Numbered like any frame.
   */
  onReset(seq?: number): void;
  /**
   * Whether the agent runtime is on the hub. Sent on connect and on every
   * change; state, not history, so it carries no `seq`. `tools` is how its
   * tool servers stand (CLEAN-245): null when all answer, and from a hub
   * that does not send it.
   */
  onAgentStatus(connected: boolean, tools: 'connecting' | 'limited' | null): void;
  /**
   * The agent's request limit filled, or room was made early (CLEAN-224).
   * State like `agent_status`: sent on connect and on change, no `seq`.
   */
  onAgentLimit(event: IBridleAgentLimitEvent): void;
}

/**
 * One page of a conversation as the server holds it, oldest message first.
 * `nextCursor` starts the next older page; `hasMore` says there is one.
 */
export interface IBridleTranscriptPage {
  messages: IBridleMessage[];
  nextCursor: string | null;
  hasMore: boolean;
}

// ── File change proposals (CLEAN-112) ──────────────────────────

export type BridleProposalStatus = 'pending' | 'applied' | 'skipped' | 'stale' | 'refused';

/** One row of a set (import) proposal's summary list. */
export interface IBridleProposalRow {
  path: string;
  action: 'add' | 'change' | 'unchanged' | 'remove' | 'skip';
  size: number;
}

/**
 * What the app console shows of a proposal: the card is read-only here (the
 * write tools are operator-only and the app has no Files tab), so the
 * snapshot travels inside the message and is patched by `proposal_update`.
 */
export interface IBridleProposalSnapshot {
  id: string;
  agentId: string;
  agentName: string;
  kind: 'single' | 'set';
  op: 'write' | 'create' | 'import';
  path: string | null;
  mode: 'merge' | 'replace' | null;
  proposedBytes: number;
  diffStatus: 'ok' | 'too_large' | 'binary' | 'none';
  additions: number | null;
  deletions: number | null;
  changedLines: number | null;
  firstChangedLine: number | null;
  inlineDiff: string | null;
  counts: { add: number; change: number; unchanged: number; remove: number; skip: number } | null;
  rows: IBridleProposalRow[];
  more: number;
  status: BridleProposalStatus;
  actedAt: string | null;
  reason: string | null;
  restartRequired: boolean;
  createdAt: string;
}

export interface IBridleProposalUpdate {
  proposalId: string;
  status: BridleProposalStatus;
  actedAt: number;
  reason: string | null;
  restartRequired?: boolean;
}

/** A live conversation channel to one agent. */
export interface IBridleChannel {
  /**
   * Resolves with the hub's verdict — never rejects. No answer within
   * `FAILED_MS` resolves as `rejected / TIMEOUT`. `clientMessageId` is the
   * message's own id; resending with the same one is what makes a retry safe.
   */
  send(
    text: string,
    attachmentIds: string[] | undefined,
    clientMessageId: string,
  ): Promise<IBridleSendAck>;
  /** Re-open after the hub dropped the socket — e.g. once a token was renewed. */
  reconnect(): void;
  close(): void;
}

/**
 * The agent's reply to a synchronous send. `messageId`/`ts` are null when the
 * agent omits them — the store fills client-side fallbacks (generated id,
 * `Date.now()`) since those are time/UI concerns, not domain data.
 */
export interface IBridleReply {
  messageId: string | null;
  text: string;
  ts: number | null;
  /**
   * The hub's per-identity sequence of the frame that carried this. Not the
   * message's place in the flow (`IBridleMessage.seq`) — it exists so a
   * replayed frame that was already applied can be told apart and dropped.
   */
  seq?: number;
  /**
   * `stream_end` only (CLEAN-189): the agent went on to call tools in the
   * same response, so this bubble is narration between steps, not the
   * answer. The store folds it into the thinking timeline.
   */
  interim?: true;
}

/**
 * Credentials a public share-link visitor sends with every chat request.
 * Defined here rather than imported from the share slice so the bridle slice
 * stays independent of it — the share page builds the object, bridle only
 * carries it to the two headers the API reads.
 */
export interface IBridleShareContext {
  token: string;
  /** What the visitor's browser made and keeps (RANCH-79). A secret like the
   *  token: it goes into the two places below and into nothing else — not a
   *  conversation key, not a storage key, not a log line. */
  proof: string;
}

/**
 * Identifies one conversation. `key` — not `agentId` — is what the store and
 * localStorage are keyed by, so the owner's console chat and a visitor chat
 * for the same agent in the same browser stay separate. The console uses
 * `key === agentId`, which leaves already-persisted conversations in place.
 */
export interface IBridleConversation {
  key: string;
  agentId: string;
  /** Present only on a share-link conversation; absent in the console. */
  share?: IBridleShareContext;
}
