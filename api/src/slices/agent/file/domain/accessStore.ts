import { HttpException, HttpStatus } from '@nestjs/common';
import {
  ACCESS_STORE_PATH,
  isAccessStorePath,
  mayHoldAccessStore,
} from './importPath';
import type { WorkspaceFiles } from './workspaceFiles';

/**
 * Saving or deleting the agent's store of who is let in (`data/access.json`)
 * through Ranch unless the agent is stopped (RANCH-126, FR-038). Refused for
 * everybody, operators included, on the Files routes, when a proposal is
 * applied and in the file tools. Reading it is not asked here.
 */
export const AGENT_RUNNING = {
  code: 'AGENT_RUNNING',
  message:
    'Stop the agent first: while it runs, it writes its own copy over this file.',
} as const;

/**
 * Whether the agent may write the store, by its row: every status but
 * `stopped`. No row has no pod, so nothing writes.
 *
 * Why only `stopped` lets a save through: a pod that is alive writes its own
 * copy of that file over an edit about 30 s after anything at its door
 * changes, and a pod is alive in more statuses than `running`. `unreachable`
 * has not reached the hub, and `failed` can be a container that keeps
 * restarting. A status added later is refused too, until it is let in here.
 */
export function agentWritesAccessStore(
  agent: { status?: string | null } | null | undefined,
): boolean {
  return agent != null && agent.status !== 'stopped';
}

/**
 * Whether a delete of `path` would remove the store: the file itself, or,
 * with `recursive`, a folder that holds it today. A folder that only could
 * hold it is not counted: operators delete folders of a running agent.
 */
export async function deleteRemovesAccessStore(
  files: Pick<WorkspaceFiles, 'headEtag'>,
  agentId: string,
  path: string,
  recursive?: boolean,
): Promise<boolean> {
  if (!recursive) return isAccessStorePath(path);
  return (
    mayHoldAccessStore(path) &&
    (await files.headEtag(agentId, ACCESS_STORE_PATH)) !== null
  );
}

/** The refusal as a route answers it: 409 with `{ code, message }`. */
export class AgentRunningRefusal extends HttpException {
  constructor() {
    super(AGENT_RUNNING, HttpStatus.CONFLICT);
  }
}
