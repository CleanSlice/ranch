// How a change to an agent's connections reaches the agent (RANCH-126,
// specs/055-agent-connections/research.md R12): save it; restart the agent
// and follow that restart; read the state. The person presses one button.
//
// Pure on purpose: no Vue, no Nuxt alias, no clock. Everything that touches
// the API or the screen is handed in, so `bun test` runs the order itself.

export type ApplyStep = 'save' | 'restart' | 'follow' | 'read';

export interface IApplyActions {
  /**
   * Saves the connection, or its removal; throws the API's refusal. Left out
   * when the change is saved already and only waits for the agent.
   */
  save?: () => Promise<void>;
  /** The agent's status as the console holds it now. */
  status: () => string | undefined;
  restart: () => Promise<void>;
  /** Resolves once the agent is no longer on its way up. */
  settled: () => Promise<void>;
  /**
   * Reads the state again and answers the connection's word; null when the
   * read failed or names none. It does not throw.
   */
  readState: () => Promise<string | null>;
  /** Told as each step begins, so the window can show where the change is. */
  at?: (step: ApplyStep) => void;
}

export type ApplyOutcome =
  /** The save was refused: nothing was stored and nothing else was done. */
  | { kind: 'refused'; error: unknown }
  /** Saved, and the restart could not be asked for: the change still waits. */
  | { kind: 'restart_failed'; error: unknown }
  | { kind: 'applied'; state: string | null };

const STARTING = ['pending', 'deploying'];
// A failed agent holds no instance either: the API reads both as `stopped`,
// and starting it is the person's to ask for.
const NOT_RUNNING = ['stopped', 'failed'];

/** The agent is on its way up: a restart asked for now would cut that short. */
export function isStarting(status: string | undefined): boolean {
  return STARTING.includes(status ?? '');
}

export async function applyPlan(actions: IApplyActions): Promise<ApplyOutcome> {
  const at = actions.at ?? (() => {});
  const read = () => {
    at('read');
    return actions.readState();
  };

  if (actions.save) {
    at('save');
    try {
      await actions.save();
    } catch (error) {
      return { kind: 'refused', error };
    }
  }

  const status = actions.status() ?? '';
  // Nothing runs to take the change: the next start takes it.
  if (NOT_RUNNING.includes(status)) return { kind: 'applied', state: await read() };

  if (isStarting(status)) {
    // A start somebody else asked for is not cut short. Whether it began
    // before the save, and so read the old file, is the state's to say.
    at('follow');
    await actions.settled();
    const state = await read();
    if (state !== 'waiting') return { kind: 'applied', state };
  }

  at('restart');
  try {
    await actions.restart();
  } catch (error) {
    return { kind: 'restart_failed', error };
  }
  at('follow');
  await actions.settled();
  return { kind: 'applied', state: await read() };
}
