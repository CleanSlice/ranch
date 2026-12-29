/**
 * The runtime's access store, `data/access.json` in the agent's files
 * (RANCH-68). The runtime lets in, without a code, the console's operators
 * (they arrive as `admin`), the people this store holds as active and, by
 * Ranch's word on the message, a person signed in to Ranch (runtime 0.42.0)
 * and a visitor with a share link (0.46.0); under its default strategy
 * (approval) anybody else is answered "Access denied, send this code to the
 * bot owner". A User who created the agent arrives
 * under their own id, so Ranch puts its creator in the store as active
 * before each deploy: what an operator approving the code would do, and no
 * more. The strategy stays what it is, and the creator gets none of the
 * runtime's admin powers.
 */
export const RUNTIME_ACCESS_PATH = 'data/access.json';

interface IRuntimeUserRecord {
  userId: string;
  status: string;
  createdAt?: number;
  activatedAt?: number;
  [key: string]: unknown;
}

/**
 * The store with the creator active, or null when nothing is to be written:
 * the creator is already active or an admin there, or was blocked there (an
 * operator's decision, kept), or the store cannot be read (left alone rather
 * than replaced). `current` is null when the agent has no store yet.
 */
export function storeWithCreatorActive(
  current: string | null,
  creatorId: string,
  now: number,
): string | null {
  let store: Record<string, unknown> = { users: {} };
  if (current !== null && current.trim() !== '') {
    try {
      const parsed: unknown = JSON.parse(current);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return null;
      }
      store = parsed as Record<string, unknown>;
    } catch {
      return null;
    }
  }
  const rawUsers = store.users;
  if (
    rawUsers !== undefined &&
    (!rawUsers || typeof rawUsers !== 'object' || Array.isArray(rawUsers))
  ) {
    return null;
  }
  const users = (rawUsers ?? {}) as Record<string, IRuntimeUserRecord>;
  const existing = users[creatorId];
  if (existing && existing.status !== 'pending') return null;

  // A pending record loses its code: it was the code the creator was told
  // to send, and it means nothing once they are in.
  const { accessCode: _code, ...kept } = existing ?? {};
  const record: IRuntimeUserRecord = {
    ...kept,
    userId: creatorId,
    status: 'active',
    createdAt: existing?.createdAt ?? now,
    activatedAt: now,
  };
  return JSON.stringify(
    { ...store, users: { ...users, [creatorId]: record } },
    null,
    2,
  );
}
