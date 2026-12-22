import type { ConsentStates } from './consent';

export type IdentityActions = 'none' | 'identify' | 'reset' | 'reset-identify';

/**
 * What the analytics identity does when the signed-in account changes
 * (data-model.md, Identity). Only with consent is a browser tied to an
 * account; without it there is nothing to tie or untie.
 */
export function identityAction(
  prevId: string | null,
  nextId: string | null,
  consent: ConsentStates,
): IdentityActions {
  if (consent !== 'accepted' || prevId === nextId) return 'none';
  if (prevId === null) return 'identify';
  if (nextId === null) return 'reset';
  return 'reset-identify';
}
