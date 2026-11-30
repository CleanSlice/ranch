// What ONE agent is shown as, on every surface (CLEAN-285).
//
// Two sources can speak about an agent. The conversation that is open in
// this browser knows the turn frame by frame (`#bridle/utils/turnPhase`).
// The server's feed knows, coarsely, about every agent the person has, open
// or not. Both can be true at once for the open agent, and they will not
// always agree to the millisecond.
//
// docs/state.md, rule 6: one fact, one derivation. This is that derivation.
// The header, the row, the node, the tab title and the announcer render what
// this function returns and decide nothing themselves, so they cannot
// disagree.
//
// Pure on purpose: no store, no Vue, so `bun test` runs it.
import { kindMeta, kindOfPhase, type ActivityForms, type ActivityTones } from './activityKinds';

/** The open conversation's turn, from the browser's own record of it. */
export interface ILocalTurn {
  /** A `TurnPhases` value; 'idle' when nothing is going on. */
  phase: string;
  /** When the turn began (ms), if known. */
  since: number | null;
}

/** Another agent, as far as this viewer may know it. */
export interface IActivityPeer {
  agentId: string | null;
  name: string | null;
}

/** What the server's feed says about this agent for this person. */
export interface IFeedActivity {
  kind: string;
  /** When this state began (ms). */
  since: number | null;
  peer?: IActivityPeer | null;
}

export interface IIndicatorInput {
  /** The agent's lifecycle status, as the agent record has it. */
  lifecycle: string | undefined;
  /** Null when this agent's conversation is not open in this browser. */
  local: ILocalTurn | null;
  /** Null when the feed has nothing to report, or is not there. */
  feed: IFeedActivity | null;
  /** Set while another agent's question to this one is open. */
  answering: IActivityPeer | null;
  /**
   * Set while a question this agent asked in the viewer's own conversation
   * is open (RANCH-3): whom it asked, as far as the viewer may know.
   */
  asking?: IActivityPeer | null;
  /** Set for a short time after such a question was refused or failed. */
  askFailed?: IActivityPeer | null;
}

export interface IIndicator {
  kind: string;
  labelKey: string;
  labelParams: Record<string, string>;
  tone: ActivityTones;
  form: ActivityForms;
  needsPerson: boolean;
  moves: boolean;
  since: number | null;
  peer: IActivityPeer | null;
  /** Which source spoke: the open conversation, the feed, or another agent. */
  source: 'local' | 'feed' | 'peer';
}

function build(
  kind: string,
  since: number | null,
  peer: IActivityPeer | null,
  source: IIndicator['source'],
): IIndicator {
  const meta = kindMeta(kind);
  const named = peer?.name ? peer.name : null;
  // A peer is named only where the viewer may see it; otherwise the same
  // state is said without a name.
  const wantsName =
    meta.kind === 'asking' || meta.kind === 'answering' || meta.kind === 'ask_failed';
  return {
    kind: meta.kind === 'generic' ? kind : meta.kind,
    labelKey: wantsName && !named ? `${meta.labelKey}_unnamed` : meta.labelKey,
    labelParams: wantsName && named ? { name: named } : {},
    tone: meta.tone,
    form: meta.form,
    needsPerson: meta.needsPerson,
    moves: meta.moves,
    since,
    peer,
    source,
  };
}

/**
 * The indicator of an agent, or null when there is nothing to show and the
 * surface draws the agent as it always has.
 *
 * In order:
 *  1. an agent that is not running shows its lifecycle, and nothing of a turn;
 *  2. the conversation open in this browser, when it has a turn to speak of;
 *  3. the server's feed. For the open conversation an unseen reply is not
 *     shown: it is on the screen;
 *  4. another agent's open question to this one;
 *  5. nothing.
 *
 * Over that, a question this agent has open to another agent: work that
 * waits on somebody else is "asking", and one that was just refused says
 * so. Neither hides anything the person has to act on.
 */
export function indicatorFor(input: IIndicatorInput): IIndicator | null {
  const base = baseIndicator(input);
  if (input.lifecycle !== undefined && input.lifecycle !== 'running') return base;
  const peer = input.asking ?? input.askFailed ?? null;
  if (!peer) return base;
  if (base && !WORK_KINDS.has(base.kind)) return base;
  const kind = input.asking ? 'asking' : 'ask_failed';
  return build(kind, base?.since ?? null, peer, base?.source === 'local' ? 'local' : 'feed');
}

/** Kinds a question to another agent may speak over: work, or nothing at all. */
const WORK_KINDS = new Set([
  'waiting',
  'analysing',
  'writing',
  'quiet',
  'asking',
  'answering',
  'generic',
]);

function baseIndicator(input: IIndicatorInput): IIndicator | null {
  if (input.lifecycle !== undefined && input.lifecycle !== 'running') return null;

  if (input.local) {
    const kind = kindOfPhase(input.local.phase);
    if (kind) {
      // The one thing the open conversation cannot see for itself: that the
      // step it is on is a question to another agent. The feed knows, and
      // names the peer; the clock stays the conversation's own.
      const asking =
        input.feed?.kind === 'asking' &&
        (kind === 'analysing' || kind === 'waiting');
      if (asking) {
        return build('asking', input.local.since, input.feed?.peer ?? null, 'feed');
      }
      return build(kind, input.local.since, null, 'local');
    }
  }

  if (input.feed) {
    const onScreen = input.local !== null;
    if (!(onScreen && input.feed.kind === 'new_reply')) {
      return build(input.feed.kind, input.feed.since, input.feed.peer ?? null, 'feed');
    }
  }

  if (input.answering) return build('answering', null, input.answering, 'peer');

  return null;
}
