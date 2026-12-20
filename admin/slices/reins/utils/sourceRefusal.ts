/**
 * A source the API did not add (RANCH-79).
 *
 * The generated client never throws: it answers `{ data, error, response }`.
 * Adding a source by its address did not look at `error`, so a refused one
 * read as an added one: the sheet closed and no row appeared. An address is
 * now held to the outside-address rule when it is added, and its refusal
 * says what to do (use https, or have the Owner list the host). That
 * sentence is shown as received.
 */
export interface ISourceAddResult {
  data?: unknown;
  error?: unknown;
  response?: { status?: number } | null;
}

/** Call it right after the request. Throws for a refusal and for no answer. */
export function throwIfSourceRefused(res: ISourceAddResult): void {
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
  if (status && status >= 400) throw new Error(`The source was not added: HTTP ${status}`);
  // No response at all: the client sets `error` to an empty object.
  throw new Error('The source was not added: the API did not answer.');
}
