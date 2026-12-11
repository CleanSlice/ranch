import { UserRoleTypes } from '#/user/user/domain/user.types';
import { AgentQuotaTool } from './agentQuota.tool';

const as = (role: UserRoleTypes) =>
  ({ user: { sub: 'p', roles: [role] } }) as never;
const text = (r: unknown) => JSON.stringify(r);

describe('agent quota tools (RANCH-62)', () => {
  it('sets one number for the whole role for the Owner only', async () => {
    const setRoleQuota = jest.fn(() =>
      Promise.resolve({ quota: 2, differing: [] }),
    );
    const t = new AgentQuotaTool({ setRoleQuota } as never);
    expect(
      text(
        await t.setRoleAgentQuota({ quota: 2 }, null, as(UserRoleTypes.Admin)),
      ),
    ).toContain('Only the Owner');
    expect(setRoleQuota).not.toHaveBeenCalled();
    expect(
      text(
        await t.setRoleAgentQuota({ quota: 2 }, null, as(UserRoleTypes.Owner)),
      ),
    ).toContain('may now own 2');
  });

  it('takes exactly one of quota or reset', async () => {
    const t = new AgentQuotaTool({} as never);
    expect(
      text(
        await t.setUserAgentQuota(
          { userId: 'u' },
          null,
          as(UserRoleTypes.Admin),
        ),
      ),
    ).toContain('exactly one');
    expect(
      text(
        await t.setUserAgentQuota(
          { userId: 'u', quota: 1, reset: true },
          null,
          as(UserRoleTypes.Admin),
        ),
      ),
    ).toContain('exactly one');
  });
});
