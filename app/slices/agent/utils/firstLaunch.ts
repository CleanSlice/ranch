// An agent's first launch, the one the launch screen of specs/049 shows
// (RANCH-64, research R7). Pure on purpose: no Vue, no Nuxt aliases, so
// `bun test` runs it.

import { launchStepIds, type LaunchView } from './launchSteps';

/**
 * A first launch that has only been asked for (RANCH-73): Put on the orbit is
 * pressed and the server has not answered yet. The first step is under way
 * and every other is still to come, which is what the steps say once the
 * agent exists too, so the launch screen takes over from this one step on.
 */
export function pendingLaunch(): LaunchView {
  return {
    kind: 'initial',
    steps: launchStepIds('initial').map((id, i) => ({
      id,
      state: i === 0 ? 'current' : 'upcoming',
      reason: null,
    })),
    outcome: 'running',
    reached: -1,
  };
}

export interface IFirstLaunchAgent {
  status: string;
  launchContext: 'initial' | 'start' | 'restart' | null;
  firstDeployedAt: string | null;
}

const LAUNCHING = new Set(['pending', 'deploying']);
const FAILED = new Set(['failed', 'unreachable']);

/**
 * Whether the agent is in its first launch, still on its way or stopped by a
 * failure. `launchContext: 'initial'` is the server's own word for it, kept
 * for the whole launch. `firstDeployedAt` alone is not enough: the server
 * stamps it when the deploy is submitted, seconds into the launch, not when
 * the agent comes online. Before the server has said what the launch is (a
 * row just created) a row that never deployed counts too.
 *
 * Only for whoever manages the agent: the API empties both fields for a
 * reader, who keeps the chat's overlay (specs/037).
 */
export function inFirstLaunch(
  agent: IFirstLaunchAgent | null | undefined,
  canManage: boolean,
): boolean {
  if (!agent || !canManage) return false;
  if (!LAUNCHING.has(agent.status) && !FAILED.has(agent.status)) return false;
  if (agent.launchContext === 'initial') return true;
  return agent.launchContext === null && agent.firstDeployedAt === null;
}

/**
 * "Step N of M": the step the launch is on, the one that failed, or the last
 * when it is done. Counted from 1.
 */
export function launchStepNumber(view: LaunchView): { step: number; total: number } {
  const total = view.steps.length;
  if (view.outcome === 'ready') return { step: total, total };
  const at = view.steps.findIndex((s) => s.state === 'current' || s.state === 'failed');
  const step = at === -1 ? Math.min(total, view.reached + 2) : at + 1;
  return { step: Math.max(1, Math.min(total, step)), total };
}
