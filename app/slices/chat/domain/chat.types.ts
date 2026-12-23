import type { IBridleSource } from '#bridle/domain';

// Domain types for the chat slice — the clean, envelope-free shapes the app
// works with. The data layer maps SDK DTOs onto these; nothing above the data
// layer touches the generated `#api` types.

export type ChatExportFormat = 'json' | 'markdown' | 'csv';

// LLM-derived structured insights (null until the cron-batch computes them).
export interface IChatInsights {
  topics: string[];
  sentiment: 'positive' | 'neutral' | 'negative' | 'mixed';
  resolved: boolean;
  language: string;
}

// The current user's 👍/👎 on an assistant message.
export interface IChatFeedback {
  id: string;
  messageId: string;
  rating: number; // 1 | -1
  comment: string | null;
  source: string;
  authorId: string | null;
  createdAt: string;
}

// One of the current user's own chat sessions (index metadata). Server-scoped
// to the caller's JWT — the app never passes a user id.
export interface IChatSession {
  id: string;
  /** The agent that answered — what a cited document is fetched through (CLEAN-138). */
  agentId: string;
  channel: string;
  externalUserId: string;
  sessionKey: string;
  title: string | null;
  preview: string | null;
  lastRole: string | null;
  lastMessageAt: string;
  messageCount: number;
  userMessageCount: number;
  summary: string | null;
  insights: IChatInsights | null;
  archived: boolean;
  createdAt: string;
  updatedAt: string;
}

// End users only ever see conversational roles — tool events are filtered
// server-side; `summary` marks where compaction folded older turns.
export type ChatMessageRole = 'user' | 'assistant' | 'summary';

/** A file sent with a user message — metadata only, history has no download. */
export interface IChatAttachment {
  id: string;
  name: string;
  mimeType: string;
  size: number;
  kind: 'image' | 'text' | 'binary';
}

export interface IChatMessage {
  id: string;
  role: ChatMessageRole;
  /** For user turns: what the person typed, without inlined file contents. */
  text: string;
  ts: number;
  attachments?: IChatAttachment[];
  /**
   * What an assistant answer drew on (CLEAN-138), the same list the live
   * chat shows under the bubble. Absent when the answer cited nothing.
   */
  sources?: IBridleSource[];
  /**
   * Assistant turns only (CLEAN-189): narration the agent wrote before calling
   * a tool, not a reply. The history folds it into a thinking block, the way
   * the live chat showed it (CLEAN-242).
   */
  interim?: true;
  /** User turns only (RANCH-105): a scheduled job's prompt, which nobody typed. */
  scheduled?: true;
}

/**
 * What the own list is asked for. Everything is optional: with nothing set it
 * is the first page of the current conversations with every agent.
 */
export interface IChatListQuery {
  page?: number;
  perPage?: number;
  /** The conversations closed by "New chat" instead of the current ones. */
  archived?: boolean;
  /** Only the conversations with this agent (CLEAN-248). */
  agentId?: string;
  /** Title or last message contains this text (CLEAN-248). */
  search?: string;
}

export interface IChatListResult {
  items: IChatSession[];
  total: number;
  page: number;
  perPage: number;
}

export interface IChatMessagesResult {
  messages: IChatMessage[];
  nextCursor: string | null;
  hasMore: boolean;
}

export interface IChatMessagesQuery {
  limit?: number;
  cursor?: string;
}

export interface IChatSyncResult {
  scannedAgents: number;
  scannedFiles: number;
  upserted: number;
  skipped: number;
}

// A downloaded transcript, ready for the browser to save. The data layer
// resolves the bytes + filename; the store performs the actual download.
export interface IChatExportFile {
  blob: Blob;
  filename: string;
}

/** Defensive empty list — used when the server returns an empty envelope. */
export function emptyChatList(page = 1, perPage = 50): IChatListResult {
  return { items: [], total: 0, page, perPage };
}

/** Defensive empty message page. */
export function emptyChatMessages(): IChatMessagesResult {
  return { messages: [], nextCursor: null, hasMore: false };
}
