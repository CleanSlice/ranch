// A refused write of an account, in the words the API sent (RANCH-79).
//
// The generated client never throws: a refusal arrives as
// `{ error, response }`, where `error` is the response body, and `data` is
// simply missing. The gateway used to look at `data` alone, so a password
// the API turned down read "User create returned no data", which the form
// never showed: the button stayed at "Creating…" and nothing said why.
// The API's sentence says why, and it is shown as received.

export interface IUserWriteResult {
  data?: unknown;
  error?: unknown;
  response?: { status?: number } | null;
}

/** Throws for a refusal and for a request that got no answer. */
export function throwIfUserWriteRefused(res: IUserWriteResult, action: string): void {
  const failure = res.error;
  if (failure === undefined || failure === null) return;

  const body = (typeof failure === 'object' ? failure : {}) as { message?: unknown };
  // The validation of a body answers with a list of sentences, one a field.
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

/** What a form shows for a write that threw. */
export function userWriteFailure(err: unknown, fallback: string): string {
  return err instanceof Error && err.message ? err.message : fallback;
}
