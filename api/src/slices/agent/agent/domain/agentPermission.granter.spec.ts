import {
  grantNotCoveringOf,
  type ICallerParty,
} from '#/user/auth/domain/auth.types';
import { UserRoleTypes } from '#/user/user/domain';
import {
  MemoryAgentAccessGateway,
  usersGateway,
} from '#/user/agentAccess/domain/__fixtures__/agentAccess';
import { AgentAccessService } from '#/user/agentAccess/domain/agentAccess.service';
import type { IAgentGateway } from './agent.gateway';
import type { IAgentData } from './agent.types';
import { AgentPermissionService } from './agentPermission.service';

/**
 * RANCH-8, owner decision C10 (FR-014, FR-015, FR-016). The fourth line of
 * `canManage`, the one an assistant ability opens, now also asks whoever
 * ticked the ability: the Owner's pick works on every agent the person
 * reaches, an Admin's only on those the Admin reaches at the time of use,
 * and a pick whose Admin is gone, disabled or no longer an Admin opens no
 * agent. The reach is the real one, over lists in memory.
 *
 * Agents A, B, C. `lim` is an Admin limited to A; `open` an Admin with no
 * lists; the User reaches every agent.
 */

const agent = (id: string, name: string): IAgentData =>
  ({ id, name, isAdmin: false, createdById: null }) as IAgentData;
const AGENTS = [
  agent('A', 'alpha'),
  agent('B', 'bravo'),
  agent('C', 'charlie'),
];

function make(
  people: { id: string; role: UserRoleTypes; status?: string }[] = [
    { id: 'owner', role: UserRoleTypes.Owner },
    { id: 'lim', role: UserRoleTypes.Admin },
    { id: 'open', role: UserRoleTypes.Admin },
    { id: 'user', role: UserRoleTypes.User },
  ],
) {
  const lists = new MemoryAgentAccessGateway(['A', 'B', 'C']);
  lists.seed('lim', true, [{ agentId: 'A', list: 'allowed' }]);
  const access = new AgentAccessService(lists, usersGateway(people as never));
  const agents = {
    findById: (id: string) =>
      Promise.resolve(AGENTS.find((a) => a.id === id) ?? null),
    findAdmin: () => Promise.resolve(null),
  } as unknown as IAgentGateway;
  return { permission: new AgentPermissionService(agents, access), lists };
}

/** The User, admitted by an assistant ability ticked by `grantedBy`. */
const granted = (grantedBy?: string): ICallerParty => ({
  kind: 'person',
  userId: 'user',
  role: UserRoleTypes.User,
  grantedThroughAssistant: true,
  ...(grantedBy ? { grantedBy } : {}),
});

const managed = async (
  permission: AgentPermissionService,
  party: ICallerParty,
  id: string,
) => (await permission.manageable(party, id)) !== null;

describe('an assistant ability works within whoever ticked it (RANCH-8)', () => {
  it('ticked by an Admin limited to A: A works, B and C do not', async () => {
    const { permission } = make();
    expect(await managed(permission, granted('lim'), 'A')).toBe(true);
    expect(await managed(permission, granted('lim'), 'B')).toBe(false);
    expect(await managed(permission, granted('lim'), 'C')).toBe(false);
  });

  it('the refusal is noted on the party, naming the agent and nothing of the Admin', async () => {
    const { permission } = make();
    const party = granted('lim');
    await permission.manageable(party, 'B');
    expect(grantNotCoveringOf(party)).toEqual({ id: 'B', name: 'bravo' });
    expect(JSON.stringify(grantNotCoveringOf(party))).not.toContain('lim');
    // Nothing is noted for an agent the person may manage.
    const ok = granted('lim');
    await permission.manageable(ok, 'A');
    expect(grantNotCoveringOf(ok)).toBeNull();
  });

  it('ticked by the Owner, or by an Admin with no lists: every agent the User reaches (FR-016)', async () => {
    const { permission } = make();
    for (const by of [undefined, 'owner', 'open']) {
      for (const id of ['A', 'B', 'C']) {
        expect(await managed(permission, granted(by), id)).toBe(true);
      }
    }
  });

  it('follows the Admin’s ceiling at the time of use, not of granting (FR-015)', async () => {
    const { permission, lists } = make();
    expect(await managed(permission, granted('lim'), 'A')).toBe(true);
    lists.seed('lim', true, [{ agentId: 'B', list: 'allowed' }]);
    expect(await managed(permission, granted('lim'), 'A')).toBe(false);
    expect(await managed(permission, granted('lim'), 'B')).toBe(true);
  });

  it('opens nothing once its Admin is gone, disabled or a User (FR-015)', async () => {
    for (const lim of [
      null,
      { id: 'lim', role: UserRoleTypes.Admin, status: 'disabled' },
      { id: 'lim', role: UserRoleTypes.User },
    ]) {
      const { permission, lists } = make([
        { id: 'owner', role: UserRoleTypes.Owner },
        { id: 'user', role: UserRoleTypes.User },
        ...(lim ? [lim] : []),
      ]);
      // Even with no lists left, a demoted or disabled Admin vouches for nothing.
      lists.seed('lim', false, []);
      for (const id of ['A', 'B', 'C']) {
        expect(await managed(permission, granted('lim'), id)).toBe(false);
      }
    }
  });

  it('never widens the User: an agent out of the User’s reach stays not found, with no note', async () => {
    const { permission, lists } = make();
    lists.seed('user', true, [{ agentId: 'B', list: 'allowed' }]);
    const party = granted('open');
    expect(await managed(permission, party, 'A')).toBe(false);
    expect(grantNotCoveringOf(party)).toBeNull();
  });

  it('an Admin or the creator is not held to a granter: they manage by their own line', async () => {
    const { permission } = make();
    const admin: ICallerParty = {
      kind: 'person',
      userId: 'open',
      role: UserRoleTypes.Admin,
      grantedThroughAssistant: true,
      grantedBy: 'lim',
    };
    expect(await managed(permission, admin, 'C')).toBe(true);
  });
});
