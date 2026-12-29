/** What a body, or an entry of a batch, with no method to name is logged as. */
export const UNKNOWN_REQUEST = 'unknown';

// A method and a tool's name are the caller's text. Only what reads as a name
// is written, so that no line break and no megabyte reaches the log; 128 is
// the longest name MCP allows a tool.
const NAME = /^[A-Za-z0-9_./-]{1,128}$/;

const named = (value: unknown): string =>
  typeof value === 'string' && NAME.test(value) ? value : UNKNOWN_REQUEST;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function summarizeMessage(message: unknown): string {
  if (!isRecord(message)) return UNKNOWN_REQUEST;
  const method = named(message.method);
  return method === 'tools/call' && isRecord(message.params)
    ? `${method} ${named(message.params.name)}`
    : method;
}

/**
 * An MCP request body as it is written to a log: the JSON-RPC method and, for
 * a tool call, the tool's name. Nothing else of the body is read.
 *
 * A call's arguments hold what the caller typed (`set_agent_channels` carries
 * a bot token), and `params._meta["ranch/actor"]` holds the acting token of
 * the person the turn is for, a bearer-grade secret for an hour (CLEAN-232).
 * A filter would have to know every secret an argument can hold; leaving the
 * arguments out does not. A batch is summarised entry by entry.
 */
export function summarizeMcpRequest(body: unknown): string {
  const entries: unknown[] = Array.isArray(body) ? body : [body];
  return entries.map(summarizeMessage).join(', ') || UNKNOWN_REQUEST;
}
