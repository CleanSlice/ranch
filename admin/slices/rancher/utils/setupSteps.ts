// What a Ranch install still needs before its first agent can answer, as
// three steps (RANCH-31).
//
// Pure on purpose: no Vue, no Nuxt alias. It reads the status the API answers
// and nothing else, so "finished" is a fact of the install and never a flag
// somebody set: a step is done when the thing it sets up exists, however it
// came to exist.
//
// The last step is done when the Ranch admin agent exists. Its template is a
// stage of creating it (see creationStages.ts), not a condition of its own:
// an install that was set up long ago is finished whether or not its template
// files can be listed today.

export type SetupStepId = 'model' | 'storage' | 'rancher';

export type SetupStepState =
  /** What it sets up exists. */
  | 'done'
  /** The first step that is not done: the one shown open. */
  | 'open'
  /** Not done and not the first: closed, and the person may open it. */
  | 'upcoming'
  /** The last step while an earlier one is missing. */
  | 'blocked'
  /** Not done, and not this person's to do: creating the Rancher is the Owner's. */
  | 'ownerOnly';

export interface ISetupStatusFacts {
  hasLlm: boolean;
  hasS3: boolean;
  hasAdmin: boolean;
}

export interface ISetupStep {
  id: SetupStepId;
  /** 1, 2, 3: what the page prints in the circle. */
  number: number;
  state: SetupStepState;
  /** For a blocked step: the steps that have to be done first. */
  missing: SetupStepId[];
}

export interface ISetupProgress {
  steps: ISetupStep[];
  doneCount: number;
  total: number;
  /** False while the status is unknown: nothing is claimed about an install nobody asked. */
  finished: boolean;
  openStepId: SetupStepId | null;
}

export const SETUP_STEP_IDS: readonly SetupStepId[] = ['model', 'storage', 'rancher'];

export function setupSteps(
  status: ISetupStatusFacts | null,
  isOwner: boolean,
): ISetupProgress {
  if (!status) {
    return {
      steps: [],
      doneCount: 0,
      total: SETUP_STEP_IDS.length,
      finished: false,
      openStepId: null,
    };
  }

  const done: Record<SetupStepId, boolean> = {
    model: status.hasLlm,
    storage: status.hasS3,
    rancher: status.hasAdmin,
  };

  const missing: SetupStepId[] = [];
  if (!done.model) missing.push('model');
  if (!done.storage) missing.push('storage');

  let openStepId: SetupStepId | null = null;
  const steps: ISetupStep[] = SETUP_STEP_IDS.map((id, index) => {
    let state: SetupStepState;
    if (done[id]) {
      state = 'done';
    } else if (id === 'rancher' && !isOwner) {
      state = 'ownerOnly';
    } else if (id === 'rancher' && missing.length > 0) {
      state = 'blocked';
    } else if (openStepId === null) {
      state = 'open';
      openStepId = id;
    } else {
      state = 'upcoming';
    }
    return {
      id,
      number: index + 1,
      state,
      missing: state === 'blocked' ? [...missing] : [],
    };
  });

  const doneCount = steps.filter((step) => step.state === 'done').length;
  return {
    steps,
    doneCount,
    total: steps.length,
    finished: doneCount === steps.length,
    openStepId,
  };
}
