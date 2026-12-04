/**
 * Which model the Rancher thinks with (RANCH-31).
 *
 * The console used to decide it: it listed the credentials and took the
 * first active one, in whatever order the list came. The rule is here now,
 * once:
 *
 *  - a Rancher that exists uses the credential it was given;
 *  - a Rancher that is about to be created gets the earliest connected
 *    credential that is active and can chat. "Earliest" does not change when
 *    a list is re-ordered, and it is the only one on a fresh install anyway.
 *    An embedding-only credential cannot hold a conversation and is skipped.
 */

/** What a page may print about it. No key, no key state, no usage. */
export interface IRancherLlm {
  id: string;
  provider: string;
  model: string;
  label: string | null;
}

export interface IRancherLlmCandidate {
  id: string;
  provider: string;
  model: string;
  label: string | null;
  status: string;
  supportsChat: boolean;
  createdAt: Date;
}

const view = (credential: IRancherLlmCandidate): IRancherLlm => ({
  id: credential.id,
  provider: credential.provider,
  model: credential.model,
  label: credential.label,
});

/** The credential a Rancher created now would get, or null when there is none. */
export function pickRancherLlm(
  credentials: IRancherLlmCandidate[],
): IRancherLlm | null {
  let earliest: IRancherLlmCandidate | null = null;
  for (const credential of credentials) {
    if (credential.status !== 'active' || !credential.supportsChat) continue;
    if (
      !earliest ||
      credential.createdAt.getTime() < earliest.createdAt.getTime()
    ) {
      earliest = credential;
    }
  }
  return earliest ? view(earliest) : null;
}

/**
 * The model the Rancher uses, or would use. An existing Rancher answers with
 * its own credential, whatever that credential's state is now; one that has
 * none, or does not exist yet, answers with the pick.
 */
export function rancherLlmOf(
  credentials: IRancherLlmCandidate[],
  admin: { llmCredentialId: string | null } | null,
): IRancherLlm | null {
  if (admin?.llmCredentialId) {
    const own = credentials.find(
      (credential) => credential.id === admin.llmCredentialId,
    );
    if (own) return view(own);
  }
  return pickRancherLlm(credentials);
}
