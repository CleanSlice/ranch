// A refused connection request, in the words the API sent (RANCH-121).
//
// The generated client never throws: a refusal arrives as
// `{ error, response }`, where `error` is the response body. A gateway that
// looks at `data` alone reads a refused create as an empty answer and a
// refused revoke as a success. The API's sentence ("You already have 20
// connections…") is what the person has to see, so it is kept as received.
// When the API sent no sentence the message is empty, and the screen says
// its own words: the same file serves both consoles, and only one of them is
// English-only.

export interface IMcpConnectionResult {
  data?: unknown;
  error?: unknown;
  response?: { status?: number } | null;
}

export class McpConnectionRefusal extends Error {
  constructor(
    message: string,
    readonly code: string | null,
    readonly status: number | null,
  ) {
    super(message);
    this.name = 'McpConnectionRefusal';
  }
}

/** Throws for a refusal and for a request that got no answer. */
export function throwIfMcpConnectionRefused(res: IMcpConnectionResult): void {
  const failure = res.error;
  if (failure === undefined || failure === null) return;

  const body = (typeof failure === 'object' ? failure : {}) as {
    message?: unknown;
    code?: unknown;
  };
  const message = Array.isArray(body.message)
    ? body.message.filter((m): m is string => typeof m === 'string').join(' ')
    : typeof body.message === 'string'
      ? body.message
      : '';
  throw new McpConnectionRefusal(
    message,
    typeof body.code === 'string' && body.code ? body.code : null,
    res.response?.status ?? null,
  );
}
