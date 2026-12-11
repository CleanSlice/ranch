import { UserRoleTypes } from '#/user/user/domain/user.types';
import type { ICallerParty } from '#/user/auth/domain/auth.types';
import {
  canManageTemplate,
  canSeeTemplate,
  isTemplateCreator,
} from './templateVisibility';

const owner: ICallerParty = {
  kind: 'person',
  userId: 'o',
  role: UserRoleTypes.Owner,
};
const anna: ICallerParty = {
  kind: 'person',
  userId: 'a',
  role: UserRoleTypes.Admin,
};
const boris: ICallerParty = {
  kind: 'person',
  userId: 'b',
  role: UserRoleTypes.Admin,
};
const user: ICallerParty = {
  kind: 'person',
  userId: 'u',
  role: UserRoleTypes.User,
};
const guest: ICallerParty = { kind: 'guest' };

const t = (
  audience: 'private' | 'admins' | 'users',
  createdById: string | null,
) => ({
  audience,
  createdById,
});

describe('template visibility (RANCH-61)', () => {
  it('the Owner sees and changes every template', () => {
    for (const tpl of [t('private', 'a'), t('admins', null), t('users', 'b')]) {
      expect(canSeeTemplate(owner, tpl)).toBe(true);
      expect(canManageTemplate(owner, tpl)).toBe(true);
    }
  });

  it("an Administrator sees their own, and nobody else's private one", () => {
    expect(canSeeTemplate(anna, t('private', 'a'))).toBe(true);
    expect(canSeeTemplate(boris, t('private', 'a'))).toBe(false);
    expect(canSeeTemplate(boris, t('admins', 'a'))).toBe(true);
    expect(canSeeTemplate(boris, t('users', 'a'))).toBe(true);
  });

  it('an Administrator changes only their own', () => {
    expect(canManageTemplate(anna, t('admins', 'a'))).toBe(true);
    expect(canManageTemplate(boris, t('admins', 'a'))).toBe(false);
    expect(canManageTemplate(boris, t('users', 'a'))).toBe(false);
  });

  it('a template with no recorded creator is the Owner’s to change', () => {
    expect(canSeeTemplate(anna, t('admins', null))).toBe(true);
    expect(canManageTemplate(anna, t('admins', null))).toBe(false);
    expect(canSeeTemplate(anna, t('private', null))).toBe(false);
  });

  it('a User sees none through this rule', () => {
    expect(canSeeTemplate(user, t('users', null))).toBe(false);
    expect(canManageTemplate(user, t('users', 'u'))).toBe(false);
  });

  it('a caller that is not a person is not restricted', () => {
    expect(canSeeTemplate(guest, t('private', 'a'))).toBe(true);
    expect(canManageTemplate(guest, t('private', 'a'))).toBe(true);
  });

  it('names the creator only to the creator', () => {
    expect(isTemplateCreator(anna, t('private', 'a'))).toBe(true);
    expect(isTemplateCreator(boris, t('private', 'a'))).toBe(false);
    expect(isTemplateCreator(anna, t('private', null))).toBe(false);
  });
});
