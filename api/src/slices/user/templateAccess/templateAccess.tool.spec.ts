import { UserRoleTypes } from '#/user/user/domain/user.types';
import { TemplateAccessTool } from './templateAccess.tool';
import { TemplateAccessError, TemplateAccessErrorCodes } from './domain';

const req = { user: { sub: 'anna', roles: [UserRoleTypes.Admin] } } as never;
const text = (r: unknown) => JSON.stringify(r);

function tool(replace: jest.Mock) {
  const access = {
    view: () =>
      Promise.resolve({
        followsRole: false,
        templates: [],
        added: [{ id: 't-a', name: 'A', audience: 'admins', needed: true }],
        removed: [],
        version: 'v1',
      }),
    replace,
  };
  return new TemplateAccessTool(access as never);
}

describe('set_user_templates (RANCH-62)', () => {
  it('merges the change onto what the user has, with its version', async () => {
    const replace = jest.fn(() => Promise.resolve({ ok: true }));
    await tool(replace).setUserTemplates(
      { userId: 'u', add: ['t-b'], remove: ['t-c'] },
      null,
      req,
    );
    expect(replace).toHaveBeenCalledWith(
      { kind: 'person', userId: 'anna', role: UserRoleTypes.Admin },
      'u',
      {
        added: ['t-a', 't-b'],
        removed: ['t-c'],
        version: 'v1',
        agents: undefined,
      },
    );
  });

  it('names the user’s agents and changes nothing until told keep or deny', async () => {
    const replace = jest.fn(() =>
      Promise.reject(
        new TemplateAccessError(TemplateAccessErrorCodes.HasAgents, 'x', [
          { id: 'agent-u', name: 'Ursula bot', templateId: 't-a' },
        ]),
      ),
    );
    const out = await tool(replace).setUserTemplates(
      { userId: 'u', clear: ['t-a'] },
      null,
      req,
    );
    expect(text(out)).toContain('Ursula bot');
    expect(text(out)).toContain('keep');
  });

  it('asks to confirm before denying', async () => {
    const replace = jest.fn();
    const out = await tool(replace).setUserTemplates(
      { userId: 'u', remove: ['t-a'], agents: 'deny' },
      null,
      req,
    );
    expect(replace).not.toHaveBeenCalled();
    expect(text(out)).toContain('confirm: true');
  });
});
