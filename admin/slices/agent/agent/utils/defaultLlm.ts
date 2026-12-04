// Which model a new agent starts with (RANCH-31).
//
// Pure on purpose. The form used to start on "None" although a model was
// connected, and an agent without a model does not answer. The rule, in
// order:
//
//   1. no active chat model: none;
//   2. exactly one: that one;
//   3. several, and the Rancher's is among them: the Rancher's, so that a new
//      agent thinks with what the Owner already saw working;
//   4. otherwise the earliest connected one, which does not change when the
//      list is re-ordered.
//
// "None" stays a choice the person can make; it is only no longer made for
// them.

export interface ILlmChoice {
  id: string;
  status: string;
  supportsChat: boolean;
  createdAt: string;
}

export function defaultLlm(
  credentials: ILlmChoice[],
  rancherLlmId: string | null,
): string | null {
  const usable = credentials.filter(
    (credential) => credential.status === 'active' && credential.supportsChat,
  );
  if (usable.length === 0) return null;
  if (usable.length === 1) return usable[0]!.id;
  if (rancherLlmId && usable.some((credential) => credential.id === rancherLlmId)) {
    return rancherLlmId;
  }
  let earliest = usable[0]!;
  for (const credential of usable) {
    if (Date.parse(credential.createdAt) < Date.parse(earliest.createdAt)) {
      earliest = credential;
    }
  }
  return earliest.id;
}
