// The two MCP clients the connect page has steps for (RANCH-121). This is
// code, not copy: a command is the same in every language, so nothing here
// is translated and the file is the same in both consoles.

export type McpClientId = 'claude_code' | 'cursor';

export interface IMcpClientSteps {
  id: McpClientId;
  /** The client's own name, shown as it is. */
  name: string;
  /** The file the text goes into; null when it is a command for a terminal. */
  file: string | null;
  /** What the person pastes, with the address and the key already in it. */
  text(serverUrl: string, key: string): string;
}

/** What the server is called in the client's own list of servers. */
export const MCP_SERVER_NAME = 'ranch';

// Checked 2026-12-28 against https://code.claude.com/docs/en/mcp, "Example
// with Bearer token": `claude mcp add --transport http <name> <url> --header
// "Authorization: Bearer <token>"`.
export function claudeCodeCommand(serverUrl: string, key: string): string {
  return `claude mcp add --transport http ${MCP_SERVER_NAME} ${serverUrl} --header "Authorization: Bearer ${key}"`;
}

// Checked 2026-12-28 against the page https://cursor.com/docs/mcp redirects
// to (https://docs.grok.com/build/agents-window/mcp): a remote server is
// `{ "mcpServers": { "<name>": { "url", "headers": { "Authorization" } } } }`
// in `~/.cursor/mcp.json` (every project) or `.cursor/mcp.json` (one project).
export const CURSOR_CONFIG_FILE = '~/.cursor/mcp.json';

export function cursorConfig(serverUrl: string, key: string): string {
  return JSON.stringify(
    {
      mcpServers: {
        [MCP_SERVER_NAME]: {
          url: serverUrl,
          headers: { Authorization: `Bearer ${key}` },
        },
      },
    },
    null,
    2,
  );
}

export const MCP_CLIENTS: readonly IMcpClientSteps[] = [
  { id: 'claude_code', name: 'Claude Code', file: null, text: claudeCodeCommand },
  { id: 'cursor', name: 'Cursor', file: CURSOR_CONFIG_FILE, text: cursorConfig },
];

export function mcpClientSteps(id: McpClientId): IMcpClientSteps {
  return MCP_CLIENTS.find((client) => client.id === id) ?? MCP_CLIENTS[0]!;
}
