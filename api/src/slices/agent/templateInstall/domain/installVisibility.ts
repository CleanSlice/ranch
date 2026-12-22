import type { ICallerParty } from '#/user/auth/domain/auth.types';
import {
  notYoursMessage,
  type TemplateVisibilityService,
} from '#/agent/template/domain/templateVisibility.service';
import type { IInstallPlan } from './templateInstall.service';

/** What an installer is told for an id they cannot see (RANCH-61). */
export const TEMPLATE_ID_TAKEN =
  'A template with this id already exists. Install it under another id.';

export type InstallUpgradeRefusal =
  | { kind: 'taken'; message: string }
  | { kind: 'not_yours'; message: string };

/**
 * An install that upgrades a template changes it: its creator or the Owner
 * only. An id the caller cannot see is "taken", nothing more (RANCH-61).
 * Shared by the console route and the assistant's tool.
 */
export async function refuseUpgrade(
  visibility: TemplateVisibilityService | undefined,
  caller: ICallerParty,
  plan: Pick<IInstallPlan, 'templateId' | 'upgrades'>,
): Promise<InstallUpgradeRefusal | null> {
  if (!plan.upgrades || !visibility) return null;
  const found = await visibility.find(caller, plan.templateId, 'manage');
  if (found.ok) return null;
  return found.reason === 'not_found'
    ? { kind: 'taken', message: TEMPLATE_ID_TAKEN }
    : { kind: 'not_yours', message: notYoursMessage(found.creatorName) };
}

/** A preview names an installed template only to whoever can see it. */
export async function previewAsSeenBy<
  T extends {
    willCreate: boolean;
    willUpgrade: boolean;
    existingTemplateId?: string;
    warnings: string[];
  },
>(
  visibility: TemplateVisibilityService | undefined,
  caller: ICallerParty,
  result: T,
): Promise<T> {
  if (!result.existingTemplateId || !visibility) return result;
  const found = await visibility.find(caller, result.existingTemplateId, 'see');
  if (found.ok || found.reason !== 'not_found') return result;
  return {
    ...result,
    willCreate: false,
    willUpgrade: false,
    existingTemplateId: undefined,
    warnings: [...result.warnings, TEMPLATE_ID_TAKEN],
  };
}
