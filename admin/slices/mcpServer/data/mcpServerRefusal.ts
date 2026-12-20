// A refused save of a tool server, in the words the API sent (RANCH-79).
//
// The generated client never throws: a refusal arrives as
// `{ error, response }`, where `error` is the response body, and `data` is
// simply missing. The gateway looked at `data` alone, so a refused save read
// "MCP server create returned no data". An address is now held to the
// outside-address rule when it is saved or changed, and its refusal says
// what to do (use https, or have the Owner list the host): that sentence is
// shown as received.

export interface IMcpServerWriteResult {
  data?: unknown;
  error?: unknown;
  response?: { status?: number } | null;
}

/** Throws for a refusal and for a request that got no answer. */
export function throwIfMcpServerRefused(res: IMcpServerWriteResult, action: string): void {
  const failure = res.error;
  if (failure === undefined || failure === null) return;

  const body = (typeof failure === 'object' ? failure : {}) as { message?: unknown };
  const message = Array.isArray(body.message)
    ? body.message.filter((m): m is string => typeof m === 'string').join(' ')
    : typeof body.message === 'string'
      ? body.message
      : '';
  if (message) throw new Error(message);

  const status = res.response?.status;
  if (status && status >= 400) throw new Error(`${action} failed: HTTP ${status}`);
  throw new Error(
    `${action} failed: the API did not answer. Check that it is running and ` +
      "that this app's origin is listed in CORS_ORIGIN.",
  );
}
