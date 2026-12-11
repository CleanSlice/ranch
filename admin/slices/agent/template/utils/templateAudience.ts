import type { TemplateAudienceTypes } from '../domain/template.types';
import { ownerMark, type OwnerMarkTypes } from '#agent/utils/agentOwnership';

/**
 * The words for who sees a template (RANCH-61). Admin is English-only; the
 * order is the order of the choice, narrowest first, Private selected first.
 */
export const TEMPLATE_AUDIENCE_ORDER: readonly TemplateAudienceTypes[] = [
  'private',
  'admins',
  'users',
];

export const TEMPLATE_AUDIENCE_LABEL: Record<TemplateAudienceTypes, string> = {
  private: 'Private',
  admins: 'Administrators',
  users: 'Users',
};

/** One line under the choice: what the selected audience means. */
export const TEMPLATE_AUDIENCE_MEANING: Record<TemplateAudienceTypes, string> = {
  private: 'Only you and the Owner see it.',
  admins: 'Every administrator sees it and can build agents from it.',
  users: 'Administrators, and users by default: they can create agents from it.',
};

/** Whether moving from one audience to another takes it away from users. */
export function lowersFromUsers(
  from: TemplateAudienceTypes,
  to: TemplateAudienceTypes,
): boolean {
  return from === 'users' && to !== 'users';
}

/** The creator line on a template's page. */
export function templateCreatorText(t: {
  createdByMe?: boolean;
  createdBy?: { name: string | null; email: string | null } | null;
}): string {
  if (t.createdByMe) return 'Your template';
  if (!t.createdBy) return 'creator not recorded';
  const name = t.createdBy.name?.trim() || t.createdBy.email?.trim();
  return name ? `by ${name}` : 'created by a removed account';
}

/** Why a reader may not change it, in words for the page. */
export function notYoursText(t: {
  createdBy?: { name: string | null; email: string | null } | null;
}): string {
  const name = t.createdBy?.name?.trim() || t.createdBy?.email?.trim();
  return name
    ? `Only ${name} or the Owner can change this template.`
    : 'Only the Owner can change this template.';
}

/**
 * The creator mark on a template's tile: the agents' mark, except that a
 * template the Owner created carries none for anybody. It is the
 * installation's own, not somebody's personal one (RANCH-61).
 */
export function templateMark(
  t: {
    createdByOwner?: boolean;
    createdByMe?: boolean;
    createdBy?: { name: string | null; email: string | null } | null;
  },
  viewerRole: string | null | undefined,
): OwnerMarkTypes | null {
  return t.createdByOwner ? null : ownerMark(t, viewerRole);
}
