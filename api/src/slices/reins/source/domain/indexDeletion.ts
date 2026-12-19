import {
  ForbiddenException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { IIndexDeleteResult } from '../../lightrag/domain/lightrag.types';

/**
 * Deleting knowledge: what "deleted" has to mean (RANCH-79).
 *
 * A source or a base is deleted when the retrieval index holds nothing of it
 * any more. Until the index confirmed that, the row stays, with its file:
 * a row that is gone over text agents can still find is the one outcome
 * nobody can see or repair afterwards. So a deletion the index did not
 * confirm is a refusal with a reason, and the same deletion asked again
 * later finishes it.
 */

/** The code of a deletion that was not carried out because the index did not confirm. */
export const INDEX_DELETE_UNCONFIRMED_CODE = 'INDEX_DELETE_UNCONFIRMED';

/** The code of a forced delete asked for by anybody but the Owner. */
export const FORCED_DELETE_OWNER_ONLY_CODE = 'FORCED_DELETE_OWNER_ONLY';

export const FORCED_DELETE_OWNER_ONLY =
  'Only the Owner can delete knowledge without the index’s confirmation.';

/**
 * How long a deletion waits for something that is on its way into the
 * index: one upload of the source being deleted, or the index run of the
 * base being deleted, which is told to stop and finishes the upload it is
 * in.
 *
 * It waits because an upload cannot be taken back half-way: the index either
 * has the document when the request ends or it does not, and deleting before
 * that is known is how a document outlived its row. It stops waiting at 10 s
 * because somebody is waiting on the deletion (the console's request, or a
 * tool call the MCP client cuts at 60 s, with the index's own 35 s still to
 * come), while an upload is allowed two minutes. Handing a document over
 * normally takes a second or two; past 10 s the deletion is refused with
 * "still being sent to the index", and asking again is the way on.
 */
export const DELETION_WAIT_MS = 10_000;

/** Why a deletion that met an upload still in flight past the bound was refused. */
export const STILL_BEING_SENT = `a document of it is still being sent to the index and did not finish within ${DELETION_WAIT_MS / 1000} s`;

/** Why a deletion of a base whose index run did not stop within the bound was refused. */
export const INDEX_RUN_DID_NOT_STOP = `an index run of this base is still sending a document and did not stop within ${DELETION_WAIT_MS / 1000} s`;

/**
 * True when `work` ended, either way, within `ms`; false when the time ran
 * out first. The work is not cancelled: it goes on, and whoever asked knows
 * that it has not ended.
 */
export async function settledWithin(
  work: Promise<unknown>,
  ms: number,
): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<boolean>((resolve) => {
    timer = setTimeout(() => resolve(false), ms);
  });
  try {
    return await Promise.race([
      work.then(
        () => true,
        () => true,
      ),
      late,
    ]);
  } finally {
    clearTimeout(timer);
  }
}

export interface IDeleteKnowledgeOptions {
  /**
   * Delete even when the index did not confirm. For an index that will
   * never answer again; what it still holds stays there.
   */
  force?: boolean;
  /** Whether the party the call is made for is the Owner. */
  byOwner?: boolean;
}

/** What a deletion that went through did about the index. */
export interface IDeleteKnowledgeOutcome {
  /** False only after a forced delete: the row is gone, the index was not cleaned. */
  indexConfirmed: boolean;
  /** Why the index did not confirm; null when it did. */
  reason: string | null;
}

/** Asked before anything is touched: a forced delete is the Owner's alone. */
export function assertMayForceDelete(options: IDeleteKnowledgeOptions): void {
  if (options.force === true && options.byOwner !== true) {
    throw new ForbiddenException({
      code: FORCED_DELETE_OWNER_ONLY_CODE,
      message: FORCED_DELETE_OWNER_ONLY,
    });
  }
}

/** An index call that threw, read as an answer: never as "done". */
export function unconfirmedBecause(reason: string): IIndexDeleteResult {
  return { confirmed: false, reason, pools: [] };
}

/**
 * The refusal of a deletion the index did not confirm. `what` names the
 * item as a person knows it: "The source «handbook.pdf»".
 *
 * 503, as the routes already answer when the knowledge service cannot do
 * what was asked; the code lets a console tell this refusal from the rest
 * and offer the Owner the forced delete.
 */
export function indexDeleteUnconfirmed(
  what: string,
  reason: string | null,
): ServiceUnavailableException {
  return new ServiceUnavailableException({
    code: INDEX_DELETE_UNCONFIRMED_CODE,
    message:
      `${what} was not deleted: ${reason ?? 'the index did not confirm removing it'}. ` +
      'It stays listed, files included, until the index confirms: otherwise agents could still find text that nobody can see or delete here. ' +
      'Try again in a few minutes. If the index will never answer again, the Owner can delete it without the index’s confirmation.',
  });
}
