/**
 * How one tab tells the other tabs of the same browser that the person
 * signed out (RANCH-79). The tabs share one session cookie: after a
 * sign-out in one of them the others kept showing the page of somebody who
 * had left, until their next request failed.
 *
 * A write to localStorage is seen by every other tab of the origin as a
 * `storage` event, and by nobody else. The key is written and removed at
 * once: the write is the message, nothing is kept.
 *
 * A key of its own, and not the removal of the session note
 * (`ranch.session`): that note also goes away when a renewal fails in one
 * tab, which is no sign-out. A tab told about it would throw away a page
 * the person is working in, and the note is put back by whoever signs in
 * next. A session that ended is found out by each tab for itself, on its
 * next request, and shown in place.
 *
 * This file exists in both consoles (`admin`, `app`), the same text.
 */
export const SIGN_OUT_SIGNAL_KEY = 'ranch.signedOut';

/** Tell the other tabs. Called by the tab the person signed out in. */
export function announceSignOut(): void {
  try {
    localStorage.setItem(SIGN_OUT_SIGNAL_KEY, String(Date.now()));
    localStorage.removeItem(SIGN_OUT_SIGNAL_KEY);
  } catch {
    // Storage blocked: the other tabs find out on their next request.
  }
}

/** Whether a `storage` event is that announcement, and not its removal. */
export function isSignOutSignal(event: {
  key: string | null;
  newValue: string | null;
}): boolean {
  return event.key === SIGN_OUT_SIGNAL_KEY && event.newValue !== null;
}
