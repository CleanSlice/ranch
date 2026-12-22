import { UserRoleTypes } from '#/user/user/domain/user.types';
import type { ICallerParty } from '#/user/auth/domain/auth.types';
import type { ITemplateData } from './template.types';

/**
 * Who sees a template and who changes it (RANCH-61, specs/047 research R2).
 * One definition, read by the route guard, the list, every assistant tool
 * and the specs; nothing else re-derives it.
 *
 *  - The Owner sees and changes every template.
 *  - An Administrator sees their own and every template that is not
 *    private, and changes only their own.
 *  - Anybody else who is a person (a User) sees none here: what a User gets
 *    is decided by the User role's offer (RANCH-62), not by this rule.
 *  - A caller that is not a person (an agent runtime, a trusted internal
 *    call) is not restricted, as the agent access lists do not restrict it.
 */
type TemplateLike = Pick<ITemplateData, 'createdById' | 'audience'>;

/** The person this rule applies to, or null when it does not restrict. */
function personOf(caller: ICallerParty | null | undefined) {
  if (!caller || caller.kind !== 'person') return null;
  if (!caller.userId) return null;
  return { userId: caller.userId, role: caller.role };
}

export function canSeeTemplate(
  caller: ICallerParty | null | undefined,
  template: TemplateLike,
): boolean {
  const person = personOf(caller);
  if (!person) return true;
  if (person.role === UserRoleTypes.Owner) return true;
  if (person.role !== UserRoleTypes.Admin) return false;
  return (
    template.createdById === person.userId || template.audience !== 'private'
  );
}

export function canManageTemplate(
  caller: ICallerParty | null | undefined,
  template: TemplateLike,
): boolean {
  const person = personOf(caller);
  if (!person) return true;
  if (person.role === UserRoleTypes.Owner) return true;
  if (person.role !== UserRoleTypes.Admin) return false;
  // A template with no recorded creator is the Owner's to change.
  return !!template.createdById && template.createdById === person.userId;
}

/** Whether the caller created it, for the creator mark. */
export function isTemplateCreator(
  caller: ICallerParty | null | undefined,
  template: TemplateLike,
): boolean {
  const person = personOf(caller);
  return (
    !!person && !!template.createdById && template.createdById === person.userId
  );
}
