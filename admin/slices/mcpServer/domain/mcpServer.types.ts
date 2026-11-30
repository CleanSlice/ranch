// Domain types for MCP servers.

export type McpServerTransportTypes = 'streamableHttp' | 'sse';
export type McpServerAuthTypes = 'none' | 'bearer' | 'header' | 'oauth';

/**
 * Built-in servers the API hands to EVERY agent whatever its template says
 * (api: mcpServer/domain/agentMcpResolver.service.ts). A template cannot
 * detach them — an operator turns them off by disabling the row on the MCP
 * servers page — so the template page must not draw them as choices.
 * Mirrors the seeder ids; the seeder is the source of truth.
 */
export const ALWAYS_ON_MCP_IDS: readonly string[] = ['mcp-cleanslice', 'mcp-documents'];

/** Attached by the resolver only when the agent or template has knowledge bases. */
export const KNOWLEDGE_MCP_ID = 'mcp-knowledge';

/** One tool of the built-in Documents MCP server, for a template tool allowlist (CLEAN-209). */
export interface IMcpToolSummary {
  name: string;
  topic: string | null;
  title: string | null;
  description: string;
}

export interface IMcpServerData {
  id: string;
  name: string;
  description: string | null;
  url: string;
  transport: McpServerTransportTypes;
  authType: McpServerAuthTypes;
  /**
   * Whether a credential is stored. The credential itself is write-only, for
   * everybody (CLEAN-275): no answer carries it or any part of it.
   */
  authValueSet: boolean;
  /** Whether the API registered an OAuth client with this server; the id stays server-side. */
  oauthClientIdSet: boolean;
  enabled: boolean;
  builtIn: boolean;
  templateIds: string[];
  /** The Ranch assistant is built from it: read-only to anybody but the Owner (CLEAN-271). */
  assistantDependency: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ICreateMcpServerData {
  name: string;
  description?: string | null;
  url: string;
  transport?: McpServerTransportTypes;
  authType?: McpServerAuthTypes;
  /** Omitted or empty keeps the stored credential, `null` clears it, a string replaces it. */
  authValue?: string | null;
  enabled?: boolean;
}

export interface IUpdateMcpServerData {
  name?: string;
  description?: string | null;
  url?: string;
  transport?: McpServerTransportTypes;
  authType?: McpServerAuthTypes;
  authValue?: string | null;
  enabled?: boolean;
}
