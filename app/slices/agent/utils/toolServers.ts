// The rows of the "Tool servers" block of an agent's configuration
// (RANCH-137): each server it connects to, and how that connection stands.
//
// Pure on purpose: no Vue, no Nuxt aliases, so `bun test` runs it.

export type ToolServerStates = 'connected' | 'retrying' | 'refused';

export interface IToolServerRow {
  name: string;
  state: ToolServerStates;
}

/**
 * The servers of one agent, as the person may see them.
 *
 * shortcut: answers no rows for every agent, so the block shows its empty
 * state. The per-agent tool state (`GET /agents/:id/tool-state`) is readable
 * by the Owner and Admins only; a separate piece of work opens it to the
 * person who runs the agent. When that lands, read it through
 * `agentStore.fetchToolState` here and map its servers to these rows.
 */
export function toolServersFor(_agentId: string): IToolServerRow[] {
  return [];
}
