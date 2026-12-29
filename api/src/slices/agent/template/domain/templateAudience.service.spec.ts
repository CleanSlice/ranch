import { UserRoleTypes } from '#/user/user/domain/user.types';
import type { ICallerParty } from '#/user/auth/domain/auth.types';
import type { ITemplateData, TemplateAudienceTypes } from './template.types';
import {
  TemplateAudienceError,
  TemplateAudienceErrorCodes,
  TemplateAudienceService,
} from './templateAudience.service';
import { TemplateVisibilityService } from './templateVisibility.service';

const anna: ICallerParty = {
  kind: 'person',
  userId: 'anna',
  role: UserRoleTypes.Admin,
};
const boris: ICallerParty = {
  kind: 'person',
  userId: 'boris',
  role: UserRoleTypes.Admin,
};

const AT = new Date('2026-12-11T10:00:00.000Z');

function tpl(
  id: string,
  audience: TemplateAudienceTypes,
  createdById: string | null,
): ITemplateData {
  return {
    id,
    name: id,
    description: '',
    image: 'img',
    defaultConfig: {},
    defaultResources: { cpu: '1', memory: '1Gi' },
    paddockConfig: {},
    defaultKnowledgeIds: [],
    exampleQuestions: [],
    useCase: null,
    longDescription: '',
    needs: [],
    sourceUrl: null,
    sourceType: null,
    manifestJson: null,
    version: null,
    skillIds: [],
    mcpServerIds: [],
    toolAllowlist: null,
    createdById,
    audience,
    llmCredentialId: null,
    createdAt: AT,
    updatedAt: AT,
  };
}

function world() {
  const templates = new Map<string, ITemplateData>([
    ['t-anna-private', tpl('t-anna-private', 'private', 'anna')],
    ['t-anna-users', tpl('t-anna-users', 'users', 'anna')],
    ['t-old', tpl('t-old', 'admins', null)],
    ['t-olga', tpl('t-olga', 'admins', 'olga')],
  ]);
  const gateway = {
    findAll: () => Promise.resolve([...templates.values()]),
    findById: (id: string) => Promise.resolve(templates.get(id) ?? null),
    setAudience: (id: string, audience: TemplateAudienceTypes) => {
      templates.set(id, { ...templates.get(id)!, audience });
      return Promise.resolve(templates.get(id)!);
    },
  };
  const users = {
    findById: (id: string) =>
      Promise.resolve(
        (
          {
            anna: {
              id: 'anna',
              name: 'Anna Kovacs',
              email: 'a@example.test',
              role: UserRoleTypes.Admin,
            },
            boris: {
              id: 'boris',
              name: 'Boris',
              email: 'b@example.test',
              role: UserRoleTypes.Admin,
            },
            olga: {
              id: 'olga',
              name: 'Olga',
              email: 'o@example.test',
              role: UserRoleTypes.Owner,
            },
            ursula: {
              id: 'ursula',
              name: 'Ursula',
              email: 'u@example.test',
              role: UserRoleTypes.User,
            },
          } as Record<string, unknown>
        )[id] ?? null,
      ),
  };
  const agents = {
    findByTemplateId: (id: string) =>
      Promise.resolve(
        id === 't-anna-users'
          ? [
              { id: 'agent-u', name: 'Ursula bot', createdById: 'ursula' },
              { id: 'agent-a', name: 'Anna bot', createdById: 'anna' },
            ]
          : [],
      ),
  };
  const adjust = jest.fn(() => Promise.resolve());
  const access = { reaches: () => Promise.resolve(true), adjust };
  return {
    templates,
    visibility: new TemplateVisibilityService(gateway as never, users as never),
    audience: new TemplateAudienceService(
      gateway as never,
      agents as never,
      users as never,
      access as never,
    ),
    adjust,
  };
}

describe('TemplateVisibilityService (RANCH-61)', () => {
  it("lists for an Administrator their own and everybody's non-private", async () => {
    const { visibility } = world();
    expect((await visibility.listFor(boris)).map((t) => t.id).sort()).toEqual([
      't-anna-users',
      't-old',
      't-olga',
    ]);
    expect((await visibility.listFor(anna)).map((t) => t.id).sort()).toEqual([
      't-anna-private',
      't-anna-users',
      't-old',
      't-olga',
    ]);
  });

  it('answers a hidden template as one that does not exist', async () => {
    const { visibility } = world();
    expect(await visibility.find(boris, 't-anna-private', 'see')).toEqual({
      ok: false,
      reason: 'not_found',
    });
    expect(await visibility.find(boris, 'no-such', 'see')).toEqual({
      ok: false,
      reason: 'not_found',
    });
  });

  it('refuses a change to a visible template, naming its creator', async () => {
    const { visibility } = world();
    const found = await visibility.find(boris, 't-anna-users', 'manage');
    expect(found.ok).toBe(false);
    expect(found.ok === false && found.reason).toBe('not_yours');
    expect(
      found.ok === false && found.reason === 'not_yours' && found.creatorName,
    ).toBe('Anna Kovacs');
  });

  it('tells each reader whose a template is', async () => {
    const { visibility, templates } = world();
    const [view] = await visibility.present(anna, [
      templates.get('t-anna-users')!,
    ]);
    expect(view.createdByMe).toBe(true);
    expect(view.canManage).toBe(true);
    expect(view.createdBy).toEqual({
      id: 'anna',
      name: 'Anna Kovacs',
      email: 'a@example.test',
    });
    const [old] = await visibility.present(anna, [templates.get('t-old')!]);
    expect(old.createdBy).toBe(null);
    expect(old.createdByOwner).toBe(false);
    expect(old.canManage).toBe(false);
  });
});

describe('the installation’s own templates (RANCH-61)', () => {
  it('says a template the Owner created is the Owner’s, for every reader', async () => {
    const { visibility, templates } = world();
    for (const reader of [anna, boris]) {
      const [view] = await visibility.present(reader, [
        templates.get('t-olga')!,
      ]);
      expect(view.createdByOwner).toBe(true);
    }
  });
});

describe('TemplateAudienceService (RANCH-61)', () => {
  it('changes an audience with no Users’ agents at once', async () => {
    const { audience, templates } = world();
    const saved = await audience.change(
      anna,
      templates.get('t-anna-private')!,
      {
        audience: 'admins',
      },
    );
    expect(saved.audience).toBe('admins');
  });

  it('refuses once to lower from users while a User owns an agent built from it', async () => {
    const { audience, templates } = world();
    const err = await audience
      .change(anna, templates.get('t-anna-users')!, { audience: 'admins' })
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(TemplateAudienceError);
    expect((err as TemplateAudienceError).code).toBe(
      TemplateAudienceErrorCodes.HasUserAgents,
    );
    // Only the User's agent; an Administrator's agent is not theirs to lose.
    expect((err as TemplateAudienceError).agents).toEqual([
      {
        id: 'agent-u',
        name: 'Ursula bot',
        ownerId: 'ursula',
        ownerName: 'Ursula',
      },
    ]);
    expect(templates.get('t-anna-users')!.audience).toBe('users');
  });

  it('keeps the agents when told to', async () => {
    const { audience, templates, adjust } = world();
    await audience.change(anna, templates.get('t-anna-users')!, {
      audience: 'admins',
      agents: 'keep',
    });
    expect(templates.get('t-anna-users')!.audience).toBe('admins');
    expect(adjust).not.toHaveBeenCalled();
  });

  it('denies each agent to its owner when told to', async () => {
    const { audience, templates, adjust } = world();
    await audience.change(anna, templates.get('t-anna-users')!, {
      audience: 'private',
      agents: 'deny',
    });
    expect(adjust).toHaveBeenCalledWith(
      { kind: 'person', userId: 'anna', role: UserRoleTypes.Admin },
      'ursula',
      { allow: [], deny: ['agent-u'], clear: [] },
    );
    expect(templates.get('t-anna-users')!.audience).toBe('private');
  });

  it('refuses a stale version', async () => {
    const { audience, templates } = world();
    const err = await audience
      .change(anna, templates.get('t-anna-private')!, {
        audience: 'admins',
        version: '2026-01-01T00:00:00.000Z',
      })
      .catch((e: unknown) => e);
    expect((err as TemplateAudienceError).code).toBe(
      TemplateAudienceErrorCodes.Changed,
    );
  });
});
