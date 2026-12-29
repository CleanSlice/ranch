import { ForbiddenException } from '@nestjs/common';
import type { Request } from 'express';
import { asGuest, asPerson } from '#/mcp/testing';
import type { ToolResult } from '#/mcp/tooling';
import { UserRoleTypes } from '#/user/user/domain';
import type { IAgentGateway } from '#/agent/agent/domain/agent.gateway';
import type { AgentAccessService } from '#/user/agentAccess/domain/agentAccess.service';
import type { ActivityService } from './activity.service';
import { ActivityTool } from './activity.tool';
import type { IAgentActivity } from './activityKind';

/**
 * What the agents are doing in a person's own conversation, from the chat
 * (RANCH-132). What matters: whose conversation is the party the call is
 * made for, an agent out of their reach is not reported, and an ordinary
 * agent is told about itself only.
 */
const assistant = (): Request =>
  ({
    user: { sub: 'agent:agent-ops', email: '', roles: [UserRoleTypes.Owner] },
  }) as unknown as Request;

const ROWS: IAgentActivity[] = [
  { agentId: 'a1', kind: 'writing', since: Date.parse('2026-12-29T10:00:00Z') },
  {
    agentId: 'a2',
    kind: 'new_reply',
    since: Date.parse('2026-12-29T09:00:00Z'),
  },
  {
    agentId: 'a3',
    kind: 'unfinished',
    since: Date.parse('2026-12-29T08:00:00Z'),
  },
];

function harness(reachable: string[] = ['a1', 'a2']) {
  const snapshot = jest.fn(
    (_clientId: string, reaches: (agentId: string) => boolean) =>
      Promise.resolve(ROWS.filter((row) => reaches(row.agentId))),
  );
  const tool = new ActivityTool(
    { snapshot } as unknown as ActivityService,
    {
      reachableIds: () =>
        Promise.resolve({ has: (id: string) => reachable.includes(id) }),
    } as unknown as AgentAccessService,
    {
      findById: (id: string) => Promise.resolve({ id, name: 'Name of ' + id }),
    } as unknown as IAgentGateway,
  );
  return { tool, snapshot };
}

const agentsOf = (result: ToolResult) =>
  (
    JSON.parse((result.content[0] as { text: string }).text) as {
      agents: {
        agentId: string;
        agentName: string;
        kind: string;
        since: string;
      }[];
    }
  ).agents;

describe('get_my_activity (RANCH-132)', () => {
  it('reports the agents the person reaches, by name, in their own conversation', async () => {
    const { tool, snapshot } = harness();
    const result = await tool.getMyActivity(
      {},
      null,
      asPerson(assistant(), UserRoleTypes.User, 'user-1'),
    );
    expect(snapshot.mock.calls[0][0]).toBe('user-1');
    expect(agentsOf(result)).toEqual([
      {
        agentId: 'a1',
        agentName: 'Name of a1',
        kind: 'writing',
        since: '2026-12-29T10:00:00.000Z',
      },
      {
        agentId: 'a2',
        agentName: 'Name of a2',
        kind: 'new_reply',
        since: '2026-12-29T09:00:00.000Z',
      },
    ]);
  });

  it('reads the Owner’s conversations under `admin`', async () => {
    const { tool, snapshot } = harness();
    await tool.getMyActivity(
      {},
      null,
      asPerson(assistant(), UserRoleTypes.Owner, 'owner-1'),
    );
    expect(snapshot.mock.calls[0][0]).toBe('admin');
  });

  it('through an agent that is not the Ranch assistant, reports that agent only', async () => {
    const { tool } = harness();
    const through = asPerson(
      { user: { sub: 'agent:a2', email: '', roles: [] } } as unknown as Request,
      UserRoleTypes.User,
      'user-1',
    );
    expect(
      agentsOf(await tool.getMyActivity({}, null, through)).map(
        (a) => a.agentId,
      ),
    ).toEqual(['a2']);
  });

  it('a guest is refused before anything is read', async () => {
    const { tool, snapshot } = harness();
    await expect(
      tool.getMyActivity({}, null, asGuest(assistant())),
    ).rejects.toThrow(ForbiddenException);
    expect(snapshot).not.toHaveBeenCalled();
  });
});
