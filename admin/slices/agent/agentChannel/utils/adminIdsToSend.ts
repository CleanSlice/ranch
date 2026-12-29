/**
 * What a save sends as Admin chat IDs: the typed text, or `undefined` to
 * leave the field out, which keeps what the API has stored (RANCH-126).
 *
 * `loaded` is what the field held when the form opened: the channel's ids on
 * an edit, the ids kept from a removed bot on an add, else empty. The field
 * is sent only when it differs from that. So an untouched field never writes
 * over a change somebody else made meanwhile, an emptied one is sent as `''`
 * and clears the stored ids, and a new channel's empty field is left out.
 */
export function adminIdsToSend(typed: string, loaded: string): string | undefined {
  const value = typed.trim();
  return value === loaded.trim() ? undefined : value;
}
