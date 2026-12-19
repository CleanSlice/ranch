// A refused API key, in the words the API sent (RANCH-79).
//
// The generated client never throws: a refusal arrives as
// `{ error, response }`, where `error` is the response body. The gateway
// used to look at `data` alone, so a refused key read "Empty response" and
// a refused revoke read as a success. Who is issued a key is now a rule
// with a sentence of its own ("Ask the Owner to issue it"), and that
// sentence is what the person has to see: it is kept as received, with the
// `code` beside it (`KEY_ISSUER_LIMITED`, `KEY_SCOPE_OWNER_ONLY`).

export interface IApiKeyWriteResult {
  data?: unknown;
  error?: unknown;
  response?: { status?: number } | null;
}

export class ApiKeyRefusal extends Error {
  constructor(
    message: string,
    readonly code: string | null,
    readonly status: number | null,
  ) {
    super(message);
    this.name = 'ApiKeyRefusal';
  }
}

/** Throws for a refusal and for a request that got no answer. */
export function throwIfApiKeyRefused(res: IApiKeyWriteResult, action: string): void {
  const failure = res.error;
  if (failure === undefined || failure === null) return;

  const status = res.response?.status ?? null;
  const body = (typeof failure === 'object' ? failure : {}) as {
    message?: unknown;
    code?: unknown;
  };
  const code = typeof body.code === 'string' && body.code ? body.code : null;
  const message = Array.isArray(body.message)
    ? body.message.filter((m): m is string => typeof m === 'string').join(' ')
    : typeof body.message === 'string'
      ? body.message
      : '';
  if (message) throw new ApiKeyRefusal(message, code, status);
  if (status && status >= 400) {
    throw new ApiKeyRefusal(`${action} failed: HTTP ${status}`, code, status);
  }
  throw new ApiKeyRefusal(
    `${action} failed: the API did not answer. Check that it is running and ` +
      "that this app's origin is listed in CORS_ORIGIN.",
    null,
    null,
  );
}
