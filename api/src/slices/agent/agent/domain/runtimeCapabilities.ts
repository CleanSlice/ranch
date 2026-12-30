/**
 * What each side can do (RANCH-126). An agent's runtime names its abilities
 * in its handshake with the hub, the hub names its own back, and Ranch keeps
 * the names it knows on the agent (`Agent.runtimeCapabilities`). One
 * installation runs agents on different runtime images at once, so a release
 * date cannot say what one agent can do.
 *
 * Both lists are closed: a name is added here, with what it promises, and
 * nowhere else. Why: `docs/adr/runtime-capabilities.md`.
 */

/**
 * What a runtime may say. `messenger_access`: it takes a code from a person
 * Ranch signed in, and asks the hub about a messenger message before it
 * answers one.
 */
export const RUNTIME_CAPABILITIES = ['messenger_access'] as const;

/** What the hub says back. `messenger_message`: it answers that question. */
export const HUB_CAPABILITIES = ['messenger_message'] as const;

/**
 * The known names in what a runtime sent. It comes off a socket, so anything
 * may be there: what is not a list gives none, and a name Ranch does not know
 * or a repeat is dropped.
 */
export function knownRuntimeCapabilities(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return RUNTIME_CAPABILITIES.filter((name) => raw.includes(name));
}
