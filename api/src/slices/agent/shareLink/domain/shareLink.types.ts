// Share-link domain contract (CLEAN-66). Pure types + constants: no Prisma,
// no DTOs, no Nest — the mapper converts records, the controllers convert DTOs.

/** Token prefix. Makes a share token recognisable and impossible to confuse
 *  with an API key (`rk_`) or a JWT. */
export const SHARE_TOKEN_PREFIX = 'sl_';

/** Entropy of the secret: 32 random bytes ⇒ 43 base64url chars (~256 bits). */
export const SHARE_TOKEN_BYTES = 32;

/** Chat identity prefix for share visitors. Guarantees no collision with a
 *  JWT `sub`, `admin`, `anon-…`, `http-…` or `sync-…` client id, which is what
 *  makes share conversations distinguishable in the chat history (FR-012). */
export const SHARE_CLIENT_PREFIX = 'share-';

/** Same rule as the existing `sanitizeAnonId` in the bridle websocket handler:
 *  what a visitor presents is opaque, url-safe and short. This is the widest
 *  shape, kept for ids from before the change (RANCH-79); a proof is held to
 *  `SHARE_PROOF_RE`. */
export const SHARE_VISITOR_RE = /^[A-Za-z0-9_-]{1,64}$/;

/**
 * The shortest proof a visitor is taken by: 22 base64url characters, 132
 * bits, which is what the share page has always minted. The shape used to
 * admit one character, when the value only named a conversation; it proves
 * its holder now, and a value that can be guessed proves nobody.
 */
export const SHARE_PROOF_MIN_LENGTH = 22;

/** A proof: the widest shape, at least `SHARE_PROOF_MIN_LENGTH` long. */
export const SHARE_PROOF_RE = /^[A-Za-z0-9_-]{22,64}$/;

/** Random bytes in the name the server gives a new visitor's conversation:
 *  16 bytes, 22 base64url characters, the length the names always had. */
export const SHARE_CHANNEL_BYTES = 16;

/**
 * How many days, counted from the moment the release reached the
 * installation, an id from before the change is still taken (RANCH-79).
 *
 * Before the change the id a browser kept was also the suffix of its
 * conversation's name, which the console, the logs and an export show. A
 * returning visitor has nothing else to show, so the id is taken once more
 * and exchanged for a proof; and until they return, their conversation
 * opens to whoever read its name, exactly as it did before. The number is
 * the length of that exposure. Thirty days is long enough for somebody who
 * talks to an agent now and then to come back once, and short enough that
 * the names on display stop being keys within a month. It is the number the
 * release note carries. After it an old id opens nothing: the conversation
 * stays where it is, readable by the people who manage the agent, and its
 * visitor starts a new one.
 */
export const SHARE_LEGACY_DOOR_DAYS = 30;

/**
 * How recently a conversation from before the change must have had a
 * message, from either side, for its old id to be taken (RANCH-79).
 *
 * The old id is all a returning browser can present that this side can
 * check, and it is on display. So while the door above is open, whoever
 * read a name can take the conversation before its visitor returns, and the
 * visitor is then the one refused. The days bound which conversations that
 * is true of: the ones somebody was in lately, and not every conversation a
 * link ever had. Thirty is the same thirty a visitor is given to return: a
 * conversation that was silent for longer than that before they came back
 * is not what the door was left open for. A visitor who was away longer
 * starts a new conversation and is told so; the old one stays where it is,
 * readable by the people who manage the agent.
 */
export const SHARE_LEGACY_RECENT_DAYS = 30;

/**
 * How many hours, counted from the release, the old id is still taken when
 * it is presented alone, with no proof beside it (RANCH-79).
 *
 * Only one thing presents it that way honestly: a tab that was open when the
 * release landed and has not been reloaded. It runs the old page, which
 * cannot make or keep a proof. Everybody else who presents the bare id read
 * it off a screen or a log, and through this path it would open the
 * conversation any number of times with nothing stored. A day covers a tab
 * left open over a working day and a night; after it the tab is told to
 * reload, and the reloaded page exchanges the id for a proof, for which the
 * thirty days above still stand. Every admission in these hours is one log
 * line.
 */
export const SHARE_LEGACY_TAB_HOURS = 24;

/** One visitor as the table holds them, without the hash of their proof:
 *  nothing above the data layer has a use for it. */
export interface IShareVisitorData {
  id: string;
  linkId: string;
  /** The conversation's visible name (`share-…`). */
  channel: string;
  /** Made by exchanging an id from before the change. */
  legacy: boolean;
  createdAt: string;
  lastSeenAt: string;
}

/** What entering a share conversation answers. */
export interface IShareVisitorEntry {
  agentId: string;
  /** The conversation's visible name (`share-…`): the chat client id. */
  channel: string;
}

/**
 * An id from before the change was exchanged for a proof. `legacyId` is what
 * sockets admitted on the id alone presented; it stays in memory and is
 * never logged.
 */
export interface IShareLegacyExchange {
  agentId: string;
  channel: string;
  legacyId: string;
}

/**
 * What a share link reads of the conversation under a name: its row id (what
 * a log line may say instead of the name), whether it was closed, when it
 * began and when it last had a message. Nothing of what was said.
 */
export interface IShareConversationTimes {
  id: string;
  archived: boolean;
  createdAt: Date;
  lastMessageAt: Date;
}

/** One persisted share-link row. Dates are ISO strings — the domain never
 *  handles `Date` instances so the state can be serialised as-is. */
export interface IShareLinkData {
  id: string;
  agentId: string;
  token: string;
  /** null ⇒ active. */
  revokedAt: string | null;
  /** null until the token has been replaced at least once. */
  rotatedAt: string | null;
  rotationCount: number;
  createdBy: string;
  updatedBy: string;
  createdAt: string;
  updatedAt: string;
}

/** Owner-facing view of the link. `token` is exposed only while the link is
 *  active — a revoked token is dead and must never be shown or reused. */
export interface IShareLinkState {
  active: boolean;
  token: string | null;
  createdAt: string | null;
  revokedAt: string | null;
  rotatedAt: string | null;
  rotationCount: number;
}

/** Longest description a visitor is sent. The admin form caps its field at
 *  the same length; this also covers descriptions saved before the cap. */
export const SHARE_DESCRIPTION_MAX = 500;

/** Accepted attachment types as the families a visitor is told about. */
export type ShareAttachmentKind =
  | 'image'
  | 'pdf'
  | 'document'
  | 'spreadsheet'
  | 'presentation'
  | 'text';

/** A template skill as a visitor sees it: what it is called and what it is
 *  for. No id, no body, no source. */
export interface IShareSkill {
  title: string;
  description: string | null;
}

/** The configured request limits, values only. Never usage, never a wait:
 *  the allowance is shared, so either would tell one visitor about the
 *  others (CLEAN-224, FR-051). */
export interface IShareLimits {
  perMinute: number | null;
  perHour: number | null;
  perDay: number | null;
}

export interface IShareAttachments {
  maxPerMessage: number;
  maxFileBytes: number;
  maxMessageBytes: number;
  kinds: ShareAttachmentKind[];
}

/**
 * Everything a visitor learns about the agent behind a link (CLEAN-237).
 * An allowlist: what the agent is for and what it accepts. No config, no
 * resources, no workflow, no status reason, nothing about who else is
 * talking to it (FR-014).
 */
export interface IShareResolved {
  agentId: string;
  agentName: string;
  /** AgentStatusTypes as a plain string; 'running' ⇒ chat is live. */
  agentStatus: string;
  /** The agent's own description, else its template's, else null. */
  description: string | null;
  skills: IShareSkill[];
  /** What the empty chat offers to ask (RANCH-108); its template's list. */
  exampleQuestions: string[];
  /** null ⇒ the agent has no request limits. */
  limits: IShareLimits | null;
  attachments: IShareAttachments;
}

/** Machine-readable codes carried in the error body so the console can tell
 *  the failure modes apart without parsing messages. */
export const ShareLinkErrorCodes = {
  LinkInvalid: 'SHARE_LINK_INVALID',
  VisitorInvalid: 'SHARE_VISITOR_INVALID',
  /** An id from before the change that was already exchanged for a proof. */
  VisitorReplaced: 'SHARE_VISITOR_REPLACED',
  /** An id from before the change that is no longer taken: the door has
   *  closed (`SHARE_LEGACY_DOOR_DAYS`), or its conversation has been silent
   *  too long (`SHARE_LEGACY_RECENT_DAYS`). One code and one sentence for
   *  both, so the answer does not say which. */
  VisitorExpired: 'SHARE_VISITOR_EXPIRED',
  /** The old id presented alone, by a page loaded before the release, after
   *  `SHARE_LEGACY_TAB_HOURS`: the page has to be loaded again. */
  PageOutdated: 'SHARE_PAGE_OUTDATED',
  NotFound: 'SHARE_LINK_NOT_FOUND',
} as const;

/**
 * The sentences of the refusals a visitor from before the change can meet
 * (RANCH-79). Each says what was refused and what to do, and neither repeats
 * what was presented: an error body is logged and shown.
 */
export const ShareVisitorRefusals = {
  [ShareLinkErrorCodes.VisitorInvalid]:
    'The key this browser presented for the conversation cannot be one: it is too short, or it is the name of a conversation. Reload the page to get a new key.',
  [ShareLinkErrorCodes.PageOutdated]:
    'This page was loaded before an update and has to be loaded again. Reload the page: your conversation opens as it was.',
  [ShareLinkErrorCodes.VisitorReplaced]:
    'This conversation was reopened from a browser and now has a new key, kept by that browser. Reload the page: it opens the conversation if this is that browser, and starts a new one if it is not. If it was not you who reopened it, tell the person who gave you the link.',
  [ShareLinkErrorCodes.VisitorExpired]: `A conversation started before the last update can be reopened for ${SHARE_LEGACY_DOOR_DAYS} days after the update, and only if it had a message in the last ${SHARE_LEGACY_RECENT_DAYS} days. This one can no longer be reopened. Reload the page to start a new conversation.`,
} as const;

export type ShareLinkErrorCode =
  (typeof ShareLinkErrorCodes)[keyof typeof ShareLinkErrorCodes];
