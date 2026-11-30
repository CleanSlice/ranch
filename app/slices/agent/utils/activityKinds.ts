// The kinds of activity an agent can be shown in, in ONE table (CLEAN-285).
//
// The header, the agent's row, the map, the tab title and the announcer all
// read this table and nothing else: its words, its order of urgency, its
// forms. Two surfaces cannot name the same state differently because neither
// has words of its own.
//
// Adding a kind is adding a row. A kind this console has never heard of (a
// newer server may send one) is shown as general work, never as nothing.
//
// Pure on purpose: no Vue, no Nuxt aliases, so `bun test` runs it.

/** Lifecycle keeps its own colours (`agentStatus.ts`); these are for a turn. */
export type ActivityTones = 'work' | 'you' | 'bad' | 'muted';

/**
 * The shape a kind is drawn with, on a ring or on a row's edge. Every kind
 * that can be on screen together with another has a form of its own, so a
 * state is never told by colour alone.
 */
export type ActivityForms =
  | 'dashed'
  | 'dotted'
  | 'solid'
  | 'thin'
  | 'dot'
  | 'mark'
  | 'cross'
  | 'gap';

export interface IActivityKindMeta {
  kind: string;
  /** Lower is more urgent: what wins when two things are true at once. */
  urgency: number;
  /** i18n key under the agent slice. */
  labelKey: string;
  /** The conversation waits for the person, or holds something for them. */
  needsPerson: boolean;
  tone: ActivityTones;
  form: ActivityForms;
  /** Work in progress: the form may breathe. Everything else stands still. */
  moves: boolean;
}

function row(
  kind: string,
  urgency: number,
  labelKey: string,
  needsPerson: boolean,
  tone: ActivityTones,
  form: ActivityForms,
  moves: boolean,
): IActivityKindMeta {
  return { kind, urgency, labelKey, needsPerson, tone, form, moves };
}

/**
 * Most urgent first. The first block is what the conversation's connection
 * says, the second what stopped without an answer or waits for a person, the
 * third is work, the last is what is left when the work is over.
 */
const TABLE: readonly IActivityKindMeta[] = [
  row('no_connection', 10, 'turn.no_connection', false, 'muted', 'gap', false),
  row('agent_offline', 20, 'turn.agent_offline', false, 'muted', 'gap', false),
  row('unfinished', 30, 'turn.unfinished', true, 'bad', 'cross', false),
  row('not_delivered', 31, 'turn.not_delivered', true, 'bad', 'cross', false),
  row('needs_you', 40, 'turn.needs_you', true, 'you', 'mark', false),
  row('waiting_decision', 50, 'turn.waiting_decision', false, 'muted', 'thin', false),
  row('new_reply', 60, 'turn.new_reply', true, 'work', 'dot', false),
  row('ask_failed', 65, 'turn.ask_failed', false, 'bad', 'dotted', false),
  row('asking', 70, 'turn.asking', false, 'work', 'dotted', true),
  row('writing', 80, 'turn.writing', false, 'work', 'solid', true),
  row('analysing', 90, 'turn.working', false, 'work', 'dotted', true),
  row('quiet', 95, 'turn.quiet', false, 'muted', 'dotted', false),
  row('waiting', 100, 'turn.waiting', false, 'work', 'dashed', false),
  row('sending', 110, 'turn.sending', false, 'work', 'dashed', false),
  row('answering', 120, 'turn.answering', false, 'muted', 'thin', false),
  row('done', 130, 'turn.done', false, 'work', 'solid', false),
];

/** What a kind nobody listed is shown as: general work, with its own word. */
export const GENERIC_KIND: IActivityKindMeta = row(
  'generic',
  90,
  'turn.working',
  false,
  'work',
  'dotted',
  true,
);

const BY_KIND = new Map(TABLE.map((meta) => [meta.kind, meta]));

/** Every kind the console has a word for, most urgent first. */
export const ACTIVITY_KINDS: readonly IActivityKindMeta[] = TABLE;

export function kindMeta(kind: string): IActivityKindMeta {
  return BY_KIND.get(kind) ?? GENERIC_KIND;
}

/**
 * The phase of the open conversation (`#bridle/utils/turnPhase`) as a kind.
 * The header keeps the finer phase for its own line; everything else needs
 * only the kind.
 */
const PHASE_KIND: Record<string, string> = {
  sending: 'sending',
  sending_slow: 'sending',
  waiting: 'waiting',
  step: 'analysing',
  writing: 'writing',
  quiet: 'quiet',
  done: 'done',
  needs_you: 'needs_you',
  waiting_decision: 'waiting_decision',
  not_delivered: 'not_delivered',
  unfinished: 'unfinished',
  no_connection: 'no_connection',
  agent_offline: 'agent_offline',
};

/** Null for `idle` and for a phase that has no kind: nothing to show. */
export function kindOfPhase(phase: string): string | null {
  return PHASE_KIND[phase] ?? null;
}

/** Of several kinds that hold at once, the one a surface shows. */
export function mostUrgent(kinds: readonly string[]): string | null {
  let best: IActivityKindMeta | null = null;
  for (let i = 0; i < kinds.length; i++) {
    const kind = kinds[i];
    if (kind === undefined) continue;
    const meta = kindMeta(kind);
    if (best === null || meta.urgency < best.urgency) best = meta;
  }
  return best ? best.kind : null;
}
