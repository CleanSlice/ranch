import { NotFoundException } from '@nestjs/common';
import type { Request } from 'express';
import { asPerson } from '#/mcp/testing';
import type { ToolResult } from '#/mcp/tooling';
import { UserRoleTypes } from '#/user/user/domain';
import type { AgentAccessService } from '#/user/agentAccess/domain/agentAccess.service';
import type { ToolCatalogService } from './domain/toolCatalog.service';
import { ToolCatalogTool } from './toolCatalog.tool';

/**
 * The Tools panel from the chat (RANCH-132): for an Owner or Admin, of an
 * agent they reach, as names and titles. The descriptions stay out: they
 * are what the agent itself is given, and long.
 */
const assistant = (): Request =>
  ({
    user: { sub: 'agent:agent-ops', email: '', roles: [UserRoleTypes.Owner] },
  }) as unknown as Request;

const CATALOG = {
  agentId: 'agent-1',
  podStartedAt: '2026-12-29T10:00:00.000Z',
  listedAt: '2026-12-29T10:01:00.000Z',
  listingState: 'fresh',
  groups: [
    {
      key: 'chats_usage',
      title: 'Chats & usage',
      kind: 'builtin',
      afterRestart: true,
      tools: [
        {
          name: 'get_my_stats',
          title: 'Your statistics',
          description: 'LONG-DESCRIPTION',
          template: 'STARTER',
          destructive: false,
          inPod: false,
        },
      ],
    },
    {
      key: 'mcp:server-1',
      title: 'Docs',
      kind: 'external',
      description: 'ROW-DESCRIPTION',
      afterRestart: false,
      tools: [],
    },
  ],
};

function harness(reaches = true) {
  const forAgent = jest.fn((_id: string) => Promise.resolve(CATALOG));
  const tool = new ToolCatalogTool(
    { forAgent } as unknown as ToolCatalogService,
    {
      reaches: () => Promise.resolve(reaches),
    } as unknown as AgentAccessService,
  );
  return { tool, forAgent };
}

const textOf = (result: ToolResult) =>
  (result.content[0] as { text: string }).text;

const asAdmin = () => asPerson(assistant(), UserRoleTypes.Admin, 'admin-1');

describe('list_agent_tools (RANCH-132)', () => {
  it('gives an operator the groups with names, titles and the pod flag, and no description', async () => {
    const { tool } = harness();
    const result = await tool.listAgentTools(
      { id: 'agent-1' },
      null,
      asAdmin(),
    );
    expect(JSON.parse(textOf(result))).toEqual({
      agentId: 'agent-1',
      podStartedAt: '2026-12-29T10:00:00.000Z',
      listedAt: '2026-12-29T10:01:00.000Z',
      listingState: 'fresh',
      total: 1,
      groups: [
        {
          key: 'chats_usage',
          title: 'Chats & usage',
          kind: 'builtin',
          afterRestart: true,
          tools: [
            {
              name: 'get_my_stats',
              title: 'Your statistics',
              destructive: false,
              inPod: false,
            },
          ],
        },
        {
          key: 'mcp:server-1',
          title: 'Docs',
          kind: 'external',
          afterRestart: false,
          tools: [],
        },
      ],
    });
    expect(textOf(result)).not.toContain('DESCRIPTION');
    expect(textOf(result)).not.toContain('STARTER');
  });

  it('an agent the caller does not reach is not found, and its catalogue is not read', async () => {
    const { tool, forAgent } = harness(false);
    const result = await tool.listAgentTools(
      { id: 'agent-1' },
      null,
      asAdmin(),
    );
    expect(textOf(result)).toContain('agent-1');
    expect(textOf(result)).not.toContain('get_my_stats');
    expect(forAgent).not.toHaveBeenCalled();
  });

  it('an agent that does not exist is not found in the same way', async () => {
    const { tool, forAgent } = harness();
    forAgent.mockRejectedValueOnce(new NotFoundException('Agent not found'));
    const gone = await tool.listAgentTools({ id: 'agent-1' }, null, asAdmin());
    const { tool: closed } = harness(false);
    const hidden = await closed.listAgentTools(
      { id: 'agent-1' },
      null,
      asAdmin(),
    );
    expect(textOf(gone)).toBe(textOf(hidden));
  });

  it('is not a User’s: refused before anything is read, and not listed for them', async () => {
    const { tool, forAgent } = harness();
    const user = asPerson(assistant(), UserRoleTypes.User, 'user-1');
    await expect(
      tool.listAgentTools({ id: 'agent-1' }, null, user),
    ).rejects.toThrow();
    expect(forAgent).not.toHaveBeenCalled();
    expect(await tool.isListedForRequest(user)).toBe(false);
    expect(await tool.isListedForRequest(asAdmin())).toBe(true);
  });
});
