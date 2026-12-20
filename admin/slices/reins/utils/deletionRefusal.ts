/**
 * A deletion the API refused (RANCH-79).
 *
 * The generated client never throws: it answers `{ data, error, response }`.
 * The two delete calls did not look at `error`, so a refused deletion read
 * as a done one and the row left the screen while it was still there.
 *
 * The API keeps a source or a knowledge base until the retrieval index
 * confirmed that it holds nothing of it any more, and says why when it did
 * not. That sentence is shown as received; the code is what tells this
 * refusal, which the Owner may override, from every other one.
 */

/** The API's code for "the index did not confirm, so nothing was deleted". */
export const INDEX_DELETE_UNCONFIRMED = 'INDEX_DELETE_UNCONFIRMED';

export class DeletionRefused extends Error {
  /** The API's code for the refusal; null when it sent none. */
  readonly code: string | null;

  constructor(message: string, code: string | null) {
    super(message);
    this.name = 'DeletionRefused';
    this.code = code;
  }
}

export interface IDeleteResult {
  error?: unknown;
  response?: { status?: number } | null;
}

/**
 * Call it right after a delete request. Returns for a deletion that went
 * through; throws `DeletionRefused` otherwise, with the API's own sentence
 * when it sent one. `what` names the item for the two cases where it sent
 * none: "The source".
 */
export function throwIfDeletionRefused(res: IDeleteResult, what: string): void {
  const failure = res.error;
  if (failure === undefined || failure === null) return;

  const body = failure as { message?: unknown; code?: unknown };
  const code = typeof body.code === 'string' && body.code ? body.code : null;
  if (typeof body.message === 'string' && body.message) {
    throw new DeletionRefused(body.message, code);
  }
  const status = res.response?.status;
  if (status && status >= 400) {
    throw new DeletionRefused(`${what} was not deleted: HTTP ${status}`, code);
  }
  // No response at all: the client sets `error` to an empty object.
  throw new DeletionRefused(
    `${what} was not deleted: the API did not answer.`,
    code,
  );
}

/** The one refusal the Owner may override with a forced delete. */
export function indexDidNotConfirm(err: unknown): boolean {
  return err instanceof DeletionRefused && err.code === INDEX_DELETE_UNCONFIRMED;
}
