// The rules of the New agent page and of its buttons (RANCH-64, specs/049).
// Pure on purpose: no Vue, no Nuxt aliases, so `bun test` runs it. Copy is
// returned as keys (docs/i18n.md).

/** What the console knows of the offer; the domain type, structurally. */
export interface IOfferLike {
  canCreate: boolean;
  reason: 'quota_zero' | 'quota_reached' | 'no_templates' | null;
  quota: { quota: number; owned: number } | null;
}

export type NewAgentEntryTypes = 'enabled' | 'disabled' | 'hidden';

export interface INewAgentEntry {
  state: NewAgentEntryTypes;
  /** For the reason of a disabled button: "You have N of N agents". */
  owned: number;
  quota: number;
}

/**
 * How New agent is shown (FR-006, contracts/ui.md). An Owner or Admin keeps
 * the button they always had. For anyone else it follows the offer: shown
 * with room, shown disabled with the reason at the limit, absent at a quota
 * of 0. An offer not known yet shows nothing rather than a button that may
 * turn out closed. With room but no template the button stays: the page is
 * where "nothing to create from" is said (US3).
 */
export function newAgentEntry(
  offer: IOfferLike | null | undefined,
  operator: boolean,
): INewAgentEntry {
  const owned = offer?.quota?.owned ?? 0;
  const quota = offer?.quota?.quota ?? 0;
  if (operator) return { state: 'enabled', owned, quota };
  if (!offer) return { state: 'hidden', owned, quota };
  if (offer.canCreate || offer.reason === 'no_templates') {
    return { state: 'enabled', owned, quota };
  }
  if (offer.reason === 'quota_reached') return { state: 'disabled', owned, quota };
  return { state: 'hidden', owned, quota };
}

/** The agent name limit the API holds (CreateMyAgentDto, 1 to 64). */
export const AGENT_NAME_MAX = 64;

/**
 * What the submit button says is missing, as a key; null when the form can
 * be sent. The name counts trimmed, as the API trims it.
 */
export function createMissingKey(
  templateId: string | null | undefined,
  name: string,
): string | null {
  const trimmed = name.trim();
  if (!templateId && !trimmed) return 'create.missing_both';
  if (!templateId) return 'create.missing_template';
  if (!trimmed) return 'create.missing_name';
  if (trimmed.length > AGENT_NAME_MAX) return 'create.name_too_long';
  return null;
}

/**
 * Whether the person already has an agent by this name (RANCH-73): the API
 * refuses it with NAME_TAKEN, comparing trimmed and case-insensitive, and the
 * page says so while the name is typed, before Put on the orbit sets the
 * hand-over going only to bring it back. The API still decides.
 */
export function nameTakenAmong(name: string, ownNames: readonly string[]): boolean {
  const wanted = name.trim().toLowerCase();
  if (!wanted) return false;
  return ownNames.some((n) => n.trim().toLowerCase() === wanted);
}

/**
 * What to call an agent's template (RANCH-117). The console knows only the
 * templates this person is offered, and the Ranch assistant's own is offered
 * to nobody; the raw id tells a person nothing.
 */
export function templateLabel(
  agent: { templateId: string; isAdmin: boolean },
  offer: { templates: readonly { id: string; name: string }[] } | null,
  offerFailed: boolean,
): { text: string } | { key: string } {
  const offered = offer?.templates.find((t) => t.id === agent.templateId);
  if (offered) return { text: offered.name };
  if (agent.isAdmin) return { key: 'sheet.template_assistant' };
  if (!offer && !offerFailed) return { text: '—' };
  return { key: 'sheet.template_unnamed' };
}
