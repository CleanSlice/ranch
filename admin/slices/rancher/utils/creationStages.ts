// Creating the Rancher, as three stages a person can read (RANCH-31).
//
// Pure on purpose: no Vue, no clock, no wording. A stage is done because a
// reported fact proves it, never because time went by, and the list is
// monotone: a later proven stage completes the ones before it. Nothing about
// a run is stored anywhere, so somebody who comes back mid-run gets the same
// answer from the same facts.

/**
 * How long the Rancher is expected to take from the button to being online,
 * past which the page says "this is taking longer than usual".
 *
 * NOT MEASURED YET, and therefore null: the note is off. The value has to
 * come from a real first start on a local install (three cold runs, three
 * warm ones; the slowest warm run rounded up to a half minute, with the six
 * readings written here), and on 2026-12-04 the local cluster this was built
 * on had no Argo and no reachable API, so no agent pod could be started. A
 * number picked without that would be a guess presented as a fact. Whoever
 * measures it replaces `null` and this paragraph (specs/044, research R6,
 * task T037).
 */
export const RANCHER_START_EXPECTED_MS: number | null = null;

export type CreationStageId = 'template' | 'starting' | 'ready';

export type CreationStageState = 'waiting' | 'running' | 'done' | 'failed';

export interface ICreationStage {
  id: CreationStageId;
  state: CreationStageState;
  /** For a failed stage: why, in the server's own words. */
  reason: string | null;
}

export interface ICreationFacts {
  /** The Rancher template exists and has its files. */
  templateReady: boolean;
  /** The Ranch admin agent exists. */
  hasAdmin: boolean;
  /** The create call has not answered yet. */
  inFlight: boolean;
  /** The refusal of the last create call, if it was refused. */
  error: { code: string; message: string } | null;
  /** The agent's status, as received. */
  agentStatus: string | null;
  /** The server's reason for a failed start, as received. */
  agentStatusReason: string | null;
  /** The agent's pod is running and ready. */
  podReady: boolean;
  /** The agent's runtime is on the hub: it can be talked to. */
  online: boolean;
  /** Since the button was pressed in this visit; null when it was not. */
  elapsedMs: number | null;
  /**
   * How long a start is expected to take (see RANCHER_START_EXPECTED_MS);
   * null while nobody has measured it, and then nothing is ever overdue.
   */
  expectedMs: number | null;
}

export interface ICreation {
  stages: ICreationStage[];
  /** The Rancher can be talked to. */
  ready: boolean;
  /** A stage failed: there is a reason to show and a retry to offer. */
  failed: boolean;
  /**
   * Not ready past the expected time. A note, not a failure: the first start
   * downloads the runtime image and is allowed to be slow.
   */
  overdue: boolean;
}

export function creationStages(facts: ICreationFacts): ICreation {
  const readyDone = facts.hasAdmin && facts.online;
  const startingDone = readyDone || (facts.hasAdmin && facts.podReady);
  // An agent that exists was made from the template: that is proof enough,
  // whatever a file listing says today.
  const templateDone = startingDone || facts.hasAdmin || facts.templateReady;

  // A refusal belongs to a call that has answered and created nothing. The
  // seed's own failure is the template's; anything else is shown at the
  // first stage that is not done.
  const refusal = !facts.inFlight && !facts.hasAdmin ? facts.error : null;
  const startFailed =
    !startingDone && facts.hasAdmin && facts.agentStatus === 'failed';

  let template: ICreationStage;
  if (templateDone) {
    template = { id: 'template', state: 'done', reason: null };
  } else if (refusal) {
    template = { id: 'template', state: 'failed', reason: refusal.message };
  } else {
    template = {
      id: 'template',
      state: facts.inFlight ? 'running' : 'waiting',
      reason: null,
    };
  }

  let starting: ICreationStage;
  if (startingDone) {
    starting = { id: 'starting', state: 'done', reason: null };
  } else if (startFailed) {
    starting = {
      id: 'starting',
      state: 'failed',
      reason: facts.agentStatusReason,
    };
  } else if (templateDone && refusal && refusal.code !== 'template_seed_failed') {
    starting = { id: 'starting', state: 'failed', reason: refusal.message };
  } else {
    starting = {
      id: 'starting',
      state:
        templateDone && (facts.hasAdmin || facts.inFlight) ? 'running' : 'waiting',
      reason: null,
    };
  }

  const ready: ICreationStage = {
    id: 'ready',
    state: readyDone ? 'done' : startingDone ? 'running' : 'waiting',
    reason: null,
  };

  const stages = [template, starting, ready];
  const failed = stages.some((stage) => stage.state === 'failed');
  return {
    stages,
    ready: readyDone,
    failed,
    overdue:
      !readyDone &&
      !failed &&
      facts.elapsedMs !== null &&
      facts.expectedMs !== null &&
      facts.elapsedMs > facts.expectedMs,
  };
}
