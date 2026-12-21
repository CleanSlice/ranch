import { NotFoundException } from '@nestjs/common';
import { UserRoleTypes } from '../../user/domain';
import { admits, appRoutes } from './__fixtures__/routeTable';

jest.mock('@kubernetes/client-node', () => ({
  KubeConfig: class {
    loadFromDefault() {}
    loadFromCluster() {}
    makeApiClient() {
      return {};
    }
  },
  CoreV1Api: class {},
  CustomObjectsApi: class {},
  Log: class {},
  Watch: class {},
}));

/**
 * The routes an agent runtime's own token may call (CLEAN-232), pinned.
 *
 * On a route, a bearer whose `sub` is `agent:<id>` is an `Agent` and nothing
 * else, whatever roles the token carries (`heldRoles` in roles.guard.ts).
 * `Agent` matches only a route that names it, so this list is everything an
 * agent's token opens over REST. That includes the Ranch admin agent, whose
 * token carries Owner: it used to open every route, and an administrator can
 * print it with the runtime's `exec` tool.
 *
 * What a runtime calls on these routes is the MCP endpoints and nothing
 * else. Its service calls (usage, browser sessions, integrations, MCP OAuth)
 * are not here: they are `@Public()` routes behind AgentServiceGuard, which
 * asks for the hub key and reads this same token beside it to say which
 * agent is calling (RANCH-79, A8; routeRoles.spec.ts pins that list).
 * `GET /agents/:id/mcps` is kept for runtimes that read their MCP list at
 * boot; the handler lets an agent read only its own.
 *
 * Adding a route here hands it to every agent on the Ranch, each of which
 * runs prompts written by other people. Say in the PR why a runtime's
 * service route or a tool will not do, and make the handler check that the agent asks about
 * itself. Contract: specs/032-agent-user-access/contracts/acting-party.md,
 * section 6.
 */
const EXPECTED_AGENT_ROUTES = [
  // Self-scoped in the handler: `sub` must be `agent:<id>` of the path.
  'GET /agents/:id/mcps',
  // The MCP endpoints (@AnyBearer in app.module.ts). The token only gets the
  // agent in; every tools/list and tools/call is answered for the party the
  // call is made for.
  'POST /mcp/mcp',
  'GET /mcp/mcp',
  'DELETE /mcp/mcp',
  'GET /mcp/sse',
  'POST /mcp/messages',
].sort();

describe('routes an agent runtime’s token may call', () => {
  it('matches the reviewed list exactly', () => {
    const actual = appRoutes()
      .filter((row) => admits(row, UserRoleTypes.Agent))
      .map((row) => row.route)
      .sort();
    expect(actual).toEqual(EXPECTED_AGENT_ROUTES);
  });

  it('names Agent explicitly on each of them: no route admits an agent by default', () => {
    const byDefault = appRoutes()
      .filter((row) => admits(row, UserRoleTypes.Agent))
      .filter((row) => !row.statedRoles?.includes(UserRoleTypes.Agent))
      .map((row) => row.route);
    expect(byDefault).toEqual([]);
  });

  it('finds the application’s routes at all, so a bad import cannot pass vacuously', () => {
    expect(appRoutes().length).toBeGreaterThan(200);
  });
});

/**
 * RANCH-79. An agent's token lives a year and the JWT guard reads no
 * database, so a deleted agent's token still verifies and is still an
 * `Agent` to RolesGuard. What it opens is the list above, and each entry
 * has to refuse it by the agent's row:
 *
 *  - the MCP endpoints: the tools handler reads the calling agent's row on
 *    every tools/list and tools/call, and a row that is gone lists nothing
 *    and runs nothing (`mcp-tools.handler.spec.ts`, `effectiveCaller.spec.ts`);
 *  - `GET /agents/:id/mcps`: the handler reads the row it is asked about,
 *    which for an agent's token is its own, and answers 404. Held below, on
 *    the handler the route table found.
 *
 * A route added to the list above lands in one of the two groups or this
 * fails, so it cannot be added without saying where a deleted agent stops.
 */
describe('a deleted agent’s token on the routes an agent may call (RANCH-79)', () => {
  const agentRoutes = () =>
    appRoutes().filter((row) => admits(row, UserRoleTypes.Agent));

  it('every such route is an MCP endpoint or the agent’s own tool-server list', () => {
    const outsideMcp = agentRoutes()
      .map((row) => row.route)
      .filter((route) => !/^[A-Z]+ \/mcp\//.test(route));
    expect(outsideMcp).toEqual(['GET /agents/:id/mcps']);
  });

  it('the agent’s own tool-server list answers 404 once its row is gone, and reads nothing else', async () => {
    const row = agentRoutes().find(
      (candidate) => candidate.route === 'GET /agents/:id/mcps',
    );
    const findById = jest.fn((_id: string) => Promise.resolve(null));
    const resolveForAgent = jest.fn();
    // The handler as the application registered it, over a gateway where
    // the agent no longer exists. Its token still says who it was, and says
    // Owner, as one issued to the assistant before this did.
    const controller = {
      agentGateway: { findById },
      mcpResolver: { resolveForAgent },
    };
    const deleted = {
      user: { sub: 'agent:agent-gone', roles: [UserRoleTypes.Owner] },
    };

    await expect(
      row!.targets.handler.call(controller, 'agent-gone', deleted),
    ).rejects.toThrow(new NotFoundException('Agent not found'));
    expect(findById).toHaveBeenCalledWith('agent-gone');
    expect(resolveForAgent).not.toHaveBeenCalled();
  });
});
