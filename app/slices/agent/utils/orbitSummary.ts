// The counts the Orbit shows (RANCH-137): the legend of the full map and the
// one line under the small map ("7 of 10 running, 1 error"). One function, so
// the two never count differently.
//
// Pure on purpose: no Vue, no Nuxt aliases, so `bun test` runs it.

import { agentStatusMeta, LEGEND_STATUSES } from './agentStatus';

export interface IOrbitSummary {
  running: number;
  total: number;
  /** Agents in a state that needs a person: failed or unreachable. */
  failed: number;
}

export function orbitSummary(agents: readonly { status: string }[]): IOrbitSummary {
  return {
    running: agents.filter((a) => a.status === 'running').length,
    total: agents.length,
    failed: agents.filter((a) => agentStatusMeta(a.status).alarm).length,
  };
}

/** The legend entries with at least one agent, in legend order. */
export function orbitLegend(agents: readonly { status: string }[]) {
  return LEGEND_STATUSES.map((status) => ({
    status,
    count: agents.filter((a) => a.status === status).length,
    meta: agentStatusMeta(status),
  })).filter((entry) => entry.count > 0);
}
