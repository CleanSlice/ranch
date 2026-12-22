// What the access editor works out by itself (CLEAN-231, spec 032): the
// sentence that says what an account's lists come to, what a pending change
// would make of them, and who may edit whom. Pure on purpose: no Vue, no
// store, no request. The server decides; this only words and predicts.

export type AccessChoice = 'none' | 'allowed' | 'denied';
export type AccessOutcomeKind = 'all' | 'all_except' | 'only' | 'none';

export const ACCESS_CHOICES: readonly AccessChoice[] = [
  'none',
  'allowed',
  'denied',
];

export const ACCESS_CHOICE_LABELS: Record<AccessChoice, string> = {
  none: 'Default',
  allowed: 'Allowed',
  denied: 'Denied',
};

/**
 * What the lists come to among the agents the viewer can see (CLEAN-284):
 * the whole account for the Owner, the part inside their view for an Admin.
 */
export interface IAccessOutcome {
  kind: AccessOutcomeKind;
  /** Visible denied for `all_except`, visible allowed for `only`, 0 otherwise. */
  count: number;
}

export interface IAccessLists {
  allowed: readonly string[];
  denied: readonly string[];
}

/** What the server said about the account, as far as a prediction needs it. */
export interface IAccessStored extends IAccessLists {
  visibleOutcome: IAccessOutcome;
  hasEntriesOutsideView: boolean;
}

export const REVIEW_TEXT =
  'The last allowed agent was deleted. This account reaches no agents until you choose.';
// The same line the assistant's `get_user_agent_access` adds (CLEAN-284):
// that there is more, never what or how much.
export const OUTSIDE_VIEW_TEXT =
  "Part of this account's access is about agents you cannot see. The Owner sees all of it.";
export const CONFIRM_OPEN_TEXT =
  'This account will reach every agent that is not denied.';

/**
 * The headline of the editor. With nothing outside the viewer's view, the
 * four sentences of data-model.md, about the whole account. With something
 * outside it (`hasEntriesOutsideView`), each is about the agents the viewer
 * can see and says so, and `OUTSIDE_VIEW_TEXT` stands under it: "Reaches
 * only these 2" read as the whole account to an Admin who could not see the
 * rest (CLEAN-284). The same sentences as the API's `outcomeSentence`.
 */
export function outcomeSentence(outcome: IAccessOutcome, outsideView = false): string {
  if (!outsideView) {
    switch (outcome.kind) {
      case 'all':
        return 'Reaches every agent';
      case 'all_except':
        return `Reaches every agent except ${outcome.count}`;
      case 'only':
        return `Reaches only these ${outcome.count}`;
      case 'none':
        return 'Reaches no agents — needs review';
    }
  }
  switch (outcome.kind) {
    case 'all':
      return 'Reaches every agent you can see';
    case 'all_except':
      return `Reaches every agent you can see except ${outcome.count}`;
    case 'only':
      return outcome.count > 0
        ? `Reaches only these ${outcome.count} of the agents you can see`
        : 'Reaches none of the agents you can see';
    case 'none':
      return 'Reaches no agents — needs review';
  }
}

/**
 * The same outcome as a value on the profile's Agent access card (RANCH-65):
 * "Reaches only 1" where the editor, which lists them, says "only these 1".
 */
export function outcomeSummary(outcome: IAccessOutcome, outsideView = false): string {
  const seen = outsideView ? ' you can see' : '';
  switch (outcome.kind) {
    case 'all':
      return `Reaches every agent${seen}`;
    case 'all_except':
      return `Reaches every agent${seen} except ${outcome.count}`;
    case 'only':
      if (outsideView && outcome.count === 0) return 'Reaches none you can see';
      return `Reaches only ${outcome.count}${seen}`;
    case 'none':
      return 'Reaches none — needs review';
  }
}

/** The card's value where the editor would say who manages the access. */
export function managedBySummary(management: AccessManagement): string {
  switch (management) {
    case 'owner':
      return 'Every agent';
    case 'self':
    case 'other_admin':
      return 'Managed by the Owner';
    default:
      return 'Managed by an administrator';
  }
}

/** The one choice a row shows: an agent is on one list or on neither. */
export function choiceOf(agentId: string, lists: IAccessLists): AccessChoice {
  if (lists.denied.includes(agentId)) return 'denied';
  if (lists.allowed.includes(agentId)) return 'allowed';
  return 'none';
}

/**
 * The whole desired state inside the viewer's view: the stored lists with
 * the person's pending choices laid over them. A row has one choice, so an
 * agent cannot end on both lists.
 */
export function applyChoices(
  stored: IAccessLists,
  pending: Readonly<Record<string, AccessChoice>>,
): { allowed: string[]; denied: string[] } {
  const touched = new Set(Object.keys(pending));
  const allowed = stored.allowed.filter(
    (id) => !touched.has(id) && !stored.denied.includes(id),
  );
  const denied = stored.denied.filter((id) => !touched.has(id));
  for (const id of touched) {
    if (pending[id] === 'allowed') allowed.push(id);
    else if (pending[id] === 'denied') denied.push(id);
  }
  return { allowed: [...new Set(allowed)], denied: [...new Set(denied)] };
}

/** The agents whose pending choice differs from what is stored. */
export function changedAgents(
  stored: IAccessLists,
  pending: Readonly<Record<string, AccessChoice>>,
): string[] {
  return Object.keys(pending).filter(
    (id) => pending[id] !== choiceOf(id, stored),
  );
}

export interface IAccessPrediction {
  outcome: IAccessOutcome;
  /** The change turns a limited account into an open one. */
  opens: boolean;
  /**
   * False when the editor cannot tell: an Admin emptying the allowed agents
   * they can see of an account that may hold more outside their view. The
   * server says which it is.
   */
  certain: boolean;
}

/**
 * What saving `desired` would make of the account, by the server's rule: it
 * is limited while it has an allowed agent, and only then.
 */
export function predictOutcome(
  stored: IAccessStored,
  desired: IAccessLists,
): IAccessPrediction {
  const allowed = desired.allowed.length;
  const denied = desired.denied.length;
  if (allowed > 0) {
    return { outcome: { kind: 'only', count: allowed }, opens: false, certain: true };
  }
  const stays = stored.visibleOutcome.kind;
  const wasLimited = stays === 'only' || stays === 'none';
  // Limited with no allowed agent in view: the allowed agents are all
  // outside it, the server carries them over, and the account stays limited.
  if (stays === 'only' && stored.allowed.length === 0) {
    return { outcome: { kind: 'only', count: 0 }, opens: false, certain: true };
  }
  // Denials outside the view are carried over too, and are not counted
  // here: among the agents the viewer can see, an open account with no
  // denied one among them reaches all of them.
  const open: IAccessOutcome =
    denied > 0 ? { kind: 'all_except', count: denied } : { kind: 'all', count: 0 };
  if (!wasLimited) return { outcome: open, opens: false, certain: true };
  return {
    outcome: open,
    opens: true,
    certain: !(stays === 'only' && stored.hasEntriesOutsideView),
  };
}

export type AccessManagement = 'editable' | 'owner' | 'self' | 'other_admin' | 'none';

interface IAccount {
  id: string;
  role: string;
}

/**
 * Who may edit whom, as the API decides it (ACCESS_NOT_EDITABLE): nobody
 * edits the Owner or themselves, the Owner edits Admins and Users, an Admin
 * edits Users. Known before any request, so none is sent that would be
 * refused.
 */
export function accessManagement(
  viewer: IAccount | null | undefined,
  target: IAccount,
): AccessManagement {
  if (target.role === 'Owner') return 'owner';
  if (!viewer) return 'none';
  if (viewer.id === target.id) return 'self';
  if (viewer.role === 'Owner') return 'editable';
  if (viewer.role !== 'Admin') return 'none';
  if (target.role === 'Admin') return 'other_admin';
  return target.role === 'User' ? 'editable' : 'none';
}

/** The one line shown in place of the editor: who manages this access. */
export function managedByLine(management: AccessManagement): string {
  switch (management) {
    case 'owner':
      return 'The Owner reaches every agent. There is no agent access to manage on this account.';
    case 'self':
      return 'Your own agent access is managed by the Owner.';
    case 'other_admin':
      return "An Admin's agent access is managed by the Owner.";
    default:
      return 'Agent access for this account is managed by an administrator.';
  }
}

/** Rows whose agent name contains the query; all of them for an empty one. */
export function filterByName<T extends { name: string }>(
  agents: readonly T[],
  query: string,
): T[] {
  const q = query.trim().toLowerCase();
  if (!q) return [...agents];
  return agents.filter((a) => a.name.toLowerCase().includes(q));
}

/** The marks on the user list: "Restricted" unless `all`, "Needs review". */
export function accessBadges(
  summary: { kind: AccessOutcomeKind; needsReview: boolean } | null | undefined,
): { restricted: boolean; needsReview: boolean } {
  if (!summary) return { restricted: false, needsReview: false };
  return { restricted: summary.kind !== 'all', needsReview: summary.needsReview };
}
