/**
 * A read that failed is not a read that found nothing (RANCH-40).
 *
 * The generated client never throws: it answers `{ data, error, response }`,
 * and for a refused or unreachable request `data` is simply missing. A gateway
 * that only looks at `data` then hands the store an empty list, the page says
 * "nothing here yet", and an operator whose request merely failed is offered
 * to create the first one. The agent gateway learned this first (CLEAN-231);
 * this is the same check for every other read, in one place.
 *
 * Call it right after the request, before `data` is looked at. It throws for
 * a refusal and for a request that never got an answer, and returns for a
 * success. With `allowNotFound`, a 404 returns too: for one record, "it does
 * not exist" is an answer, and the gateway's `null`.
 */
export interface IApiResult {
  data?: unknown;
  error?: unknown;
  response?: { status?: number } | null;
}

export function throwIfReadFailed(
  res: IApiResult,
  what: string,
  options: { allowNotFound?: boolean } = {},
): void {
  const failure = res.error;
  if (failure === undefined || failure === null) return;

  const status = res.response?.status;
  if (options.allowNotFound && status === 404) return;

  // The API's own words, as received, when it sent any.
  const message = (failure as { message?: unknown }).message;
  if (typeof message === 'string' && message) {
    throw new Error(`${what} could not be loaded: ${message}`);
  }
  if (status && status >= 400) {
    throw new Error(`${what} could not be loaded: HTTP ${status}`);
  }
  // No response at all: the client sets `error` to an empty object.
  throw new Error(
    `${what} could not be loaded: the API did not answer. Check that it is ` +
      "running and that this app's origin is listed in CORS_ORIGIN.",
  );
}
