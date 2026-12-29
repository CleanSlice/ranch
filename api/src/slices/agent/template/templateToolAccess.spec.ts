import { RANCHER_TEMPLATE_ID } from '#/rancher/domain/rancher.types';
import { UserRoleTypes } from '#/user/user/domain/user.types';
import { TemplateVisibilityService } from './domain/templateVisibility.service';
import type { ITemplateData } from './domain/template.types';
import { templateForTool, templatesForTool } from './templateToolAccess';

const AT = new Date('2026-12-11T10:00:00.000Z');
const row = (
  id: string,
  audience: ITemplateData['audience'],
  createdById: string | null,
) =>
  ({
    id,
    name: id,
    audience,
    createdById,
    createdAt: AT,
    updatedAt: AT,
  }) as ITemplateData;

const templates = [
  row('a-private', 'private', 'anna'),
  row('a-admins', 'admins', 'anna'),
  row('a-users', 'users', 'anna'),
  row(RANCHER_TEMPLATE_ID, 'users', null),
];
const visibility = new TemplateVisibilityService(
  {
    findAll: () => Promise.resolve(templates),
    findById: (id: string) =>
      Promise.resolve(templates.find((t) => t.id === id) ?? null),
  } as never,
  {
    findById: (id: string) =>
      Promise.resolve(
        id === 'anna' ? { name: 'Anna Kovacs', email: 'a@example.test' } : null,
      ),
  } as never,
);
const as = (sub: string, role: UserRoleTypes) =>
  ({ user: { sub, roles: [role] } }) as never;
const text = (r: unknown) => JSON.stringify(r);
const lookup = (id: string) =>
  Promise.resolve(templates.find((t) => t.id === id) ?? null);

describe('templateForTool (RANCH-61)', () => {
  it('answers another Administrator’s private template as not found', async () => {
    const { refusal } = await templateForTool(
      visibility,
      as('boris', UserRoleTypes.Admin),
      'a-private',
      'see',
      lookup,
    );
    expect(text(refusal)).toContain('Template a-private not found');
  });

  it('refuses a change to a visible template, naming its creator', async () => {
    const { refusal } = await templateForTool(
      visibility,
      as('boris', UserRoleTypes.Admin),
      'a-admins',
      'manage',
      lookup,
    );
    expect(text(refusal)).toContain('belongs to Anna Kovacs');
  });

  it('lets the creator and the Owner through', async () => {
    for (const caller of [
      as('anna', UserRoleTypes.Admin),
      as('olga', UserRoleTypes.Owner),
    ]) {
      const { template } = await templateForTool(
        visibility,
        caller,
        'a-private',
        'manage',
        lookup,
      );
      expect(template?.id).toBe('a-private');
    }
  });

  it('lists only what the party sees', async () => {
    const listed = await templatesForTool(
      visibility,
      as('boris', UserRoleTypes.Admin),
      () => Promise.resolve(templates),
    );
    expect(listed.map((t) => t.id)).toEqual([
      'a-admins',
      'a-users',
      RANCHER_TEMPLATE_ID,
    ]);
  });

  it('says which are offered to Users and which is the assistant’s own', async () => {
    const listed = await templatesForTool(
      visibility,
      as('boris', UserRoleTypes.Admin),
      () => Promise.resolve(templates),
    );
    expect(listed).toMatchObject([
      { id: 'a-admins', official: false, assistantOwn: false },
      { id: 'a-users', official: true, assistantOwn: false },
      { id: RANCHER_TEMPLATE_ID, official: false, assistantOwn: true },
    ]);
  });
});
