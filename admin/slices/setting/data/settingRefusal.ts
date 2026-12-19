// A refused write of a setting, in the words the API sent (RANCH-79).
//
// The generated client never throws: a refusal arrives as
// `{ error, response }`, where `error` is the response body, and `data` is
// simply missing. The gateway used to look at `data` alone, so a refused
// save read "Setting upsert returned no data" and a refused remove read as
// a success. Since some settings are the Owner's to write, an Admin can
// meet a refusal here, and its sentence says why: it is shown as received.

export interface ISettingWriteResult {
  data?: unknown;
  error?: unknown;
  response?: { status?: number } | null;
}

/** Throws for a refusal and for a request that got no answer. */
export function throwIfSettingRefused(res: ISettingWriteResult, action: string): void {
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
