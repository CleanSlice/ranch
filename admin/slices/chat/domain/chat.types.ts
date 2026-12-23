// Domain types for the admin chat slice — the clean, envelope-free shapes the
// app works with. The data layer maps SDK DTOs onto these; nothing above the
// data layer touches the generated `#api` types.
//
// The admin view is broader than the end-user one: sessions carry `agentId`,
// the transcript exposes tool/system events, and listing supports filters.

import type { IBridleSourceEntry } from '#bridle/stores/bridle';

export type ChatExportFormat = 'json' | 'markdown' | 'csv';

export type ChatChannel = 'bridle' | 'telegram' | 'slack' | 'internal';

// LLM-derived structured insights (null until computed).
export interface IChatInsights {
  topics: string[];
  sentiment: 'positive' | 'neutral' | 'negative' | 'mixed';
  resolved: boolean;
  language: string;
}

export interface IChatFeedback {
  id: string;
  messageId: string;
  rating: number; // 1 | -1
  comment: string | null;
  source: string;
  authorId: string | null;
  createdAt: string;
}

export interface IChatSession {
  id: string;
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
  summaryAt: string | null;
  insights: IChatInsights | null; // null when not yet computed
  archived: boolean;
  createdAt: string;
  updatedAt: string;
  /**
   * The signed-in person the conversation is with (CLEAN-236): an account by
   * its id, or the Owner for `externalUserId: 'admin'`. `name` is null once
   * the account is gone. Null for a visitor, a messenger chat, another agent.
   */
  person?: { name: string | null; role: string | null } | null;
  /**
   * Set when another agent handed the conversation over. `name` is that
   * agent's, when the viewer has access to it; null otherwise.
   */
  peer?: { name: string | null } | null;
  /**
   * Read as the viewer's OWN conversation (`ChatScope` `own`, CLEAN-269):
   * the row says "You", and its address asks for it the same way.
   */
  own?: boolean;
}

/**
 * Which of the two readings of a conversation is asked for (CLEAN-269).
 *
 *  - `supervised`: `/chats`, what other people said to an agent whose
 *    conversations the viewer may read. Every tool event, any channel.
 *  - `own`: `/me/chats`, the viewer's own conversation with an agent they
 *    have. The only reading there is of the Ranch assistant for anybody but
 *    the Owner, whose other conversations are the Owner's to read.
 */
export type ChatScope = 'supervised' | 'own';

/** What the viewer's own conversations can be narrowed by. */
export interface IOwnChatListQuery {
  agentId?: string;
  search?: string;
  archived?: boolean;
  page?: number;
  perPage?: number;
}

// Admins can inspect tool/system events; end users only see the first three.
export type ChatMessageRole =
  | 'user'
  | 'assistant'
  | 'summary'
  | 'tool_call'
  | 'tool_result'
  | 'system';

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
   * Assistant turns that cited sources (CLEAN-138): the same list the live
   * chat shows under the bubble, so one component draws both. Absent when
   * the answer drew on nothing.
   */
  sources?: IBridleSourceEntry[];
  /**
   * Assistant turns only (CLEAN-189): narration the agent wrote before calling
   * a tool, not a reply. The history folds it into a thinking block, the way
   * the live chat showed it (CLEAN-242).
   */
  interim?: true;
  /** User turns only (RANCH-105): a scheduled job's prompt, which nobody typed. */
  scheduled?: true;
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

export interface IChatListQuery {
  agentId?: string;
  channel?: ChatChannel;
  search?: string;
  archived?: boolean;
  includeInternal?: boolean;
  page?: number;
  perPage?: number;
}

export interface IChatMessagesQuery {
  limit?: number;
  cursor?: string;
  types?: string; // comma-separated event types (tool debug toggle)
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
export function emptyChatList(query: IChatListQuery = {}): IChatListResult {
  return { items: [], total: 0, page: query.page ?? 1, perPage: query.perPage ?? 50 };
}

/** Defensive empty message page. */
export function emptyChatMessages(): IChatMessagesResult {
  return { messages: [], nextCursor: null, hasMore: false };
}
