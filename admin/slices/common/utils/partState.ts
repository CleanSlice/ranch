/**
 * What one data part of a page is showing (RANCH-40).
 *
 * A page is on screen before its data, so each part has to say which of four
 * things is true of it. Decided here, once, because the two mistakes that
 * become possible are easy to make by hand in a template: "empty" or "not
 * found" before the server has answered, and a failure that reads as an
 * empty list.
 *
 * `status` is the request's (`useAsyncData`), `hasContent` is whether the
 * store holds something to draw. See docs/state.md, "The first frame".
 */
export type PartRequestStatus = 'idle' | 'pending' | 'success' | 'error';

export type PartStateName = 'loading' | 'shown' | 'empty' | 'failed';

export interface IPartState {
  state: PartStateName;
  /** A refresh failed behind content that stays on screen. */
  refreshFailed: boolean;
}

export function partState(input: {
  status: PartRequestStatus;
  hasContent: boolean;
}): IPartState {
  // Content wins: what is on screen is never replaced by a placeholder or an
  // error because a refresh is running or has failed.
  if (input.hasContent) {
    return { state: 'shown', refreshFailed: input.status === 'error' };
  }
  if (input.status === 'error') return { state: 'failed', refreshFailed: false };
  if (input.status === 'success') return { state: 'empty', refreshFailed: false };
  // `idle` as well as `pending`: a request that does not block starts just
  // before the first render, so during setup it has not started yet.
  return { state: 'loading', refreshFailed: false };
}
