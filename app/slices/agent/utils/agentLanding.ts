/**
 * Which agent the way into the console opens: the remembered one, else the
 * first running, else the first. "First running" beats "first in the list"
 * because an agent you can actually talk to is a better landing than one that
 * is stopped. A remembered id that is not in the list (deleted, or no longer
 * this person's) is passed over.
 */
export function landingAgent<T extends { id: string; status: string }>(
  agents: T[],
  rememberedId: string | null,
): T | null {
  return (
    agents.find((a) => a.id === rememberedId) ??
    agents.find((a) => a.status === 'running') ??
    agents[0] ??
    null
  );
}

/**
 * Whether going on from `/agents` takes over its history entry. Only when the
 * address bar already shows it (opened directly, or reached with Back): left
 * there, it would send Back forward again. On the way from another page the
 * bar still shows that page, and Back has to return to it.
 */
export function replacesEntry(addressPath: string, toPath: string): boolean {
  return addressPath === toPath;
}
