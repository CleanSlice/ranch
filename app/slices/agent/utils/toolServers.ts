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
 * The servers of one agent as the block lists them (RANCH-126), from the
 * tool state the agent store holds for it: the name as received and the
 * state, and nothing else of a server. None while the store holds no report.
 */
export function toolServersFor(
  toolState: { servers: IToolServerRow[] } | null | undefined,
): IToolServerRow[] {
  return (toolState?.servers ?? []).map(({ name, state }) => ({ name, state }));
}
