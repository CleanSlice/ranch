import { ForbiddenException, NotFoundException } from '@nestjs/common';
import type { Request } from 'express';
import { asPerson, asTrustedAgent } from '#/mcp/testing';
import { UserRoleTypes } from '#/user/user/domain';
import { KnowledgeAdminTool } from '#/reins/knowledge/knowledgeAdmin.tool';
import { BrowserTool } from '#/browser/browser.tool';
import { AgentQuotaTool } from '#/user/agentQuota/agentQuota.tool';
import { AssistantAccessTool } from '#/user/assistantAccess/assistantAccess.tool';
import { RanchToolsTool } from '#/mcpServer/ranchTools.tool';

/**
 * RANCH-135: six routes of the console that had no tool. Each tool calls the
 * service its route calls, and is refused for whoever the route refuses.
 * The seventh, skipping a file proposal, is in `file.tool.proposals.spec.ts`.
 */
const request = (roles: UserRoleTypes[]): Request =>
  ({
    user: { sub: 'agent:agent-ops', email: '', roles },
  }) as unknown as Request;
const assistant = () => request([UserRoleTypes.Owner]);
const owner = () => asPerson(assistant(), UserRoleTypes.Owner);
const admin = () => asPerson(assistant(), UserRoleTypes.Admin);
const user = () => asPerson(assistant(), UserRoleTypes.User, 'u');
const plainAgent = () => asTrustedAgent(request([UserRoleTypes.Agent]));

const textOf = (result: { content: { text: string }[] }) =>
  result.content[0].text;
const parse = (result: { content: { text: string }[] }) =>
  JSON.parse(textOf(result)) as Record<string, any>;

describe('knowledge: the graph around a label and a test question', () => {
  const harness = (enabled = true) => {
    const service = {
      getGraph: jest.fn().mockResolvedValue({
        nodes: [
          {
            id: 'n1',
            label: 'Refund',
            entityType: 'concept',
            description: 'x'.repeat(900),
          },
        ],
        edges: [
          {
            id: 'e1',
            source: 'n1',
            target: 'n2',
            weight: 1,
            keywords: 'money back',
            description: 'returns lead to refunds',
          },
        ],
        isTruncated: true,
      }),
      query: jest.fn().mockResolvedValue({
        answer: 'Within 30 days.',
        complete: true,
        references: [],
      }),
    };
    const tool = new KnowledgeAdminTool(
      service as never,
      { isEnabled: jest.fn().mockResolvedValue(enabled) } as never,
      {} as never,
      {} as never,
    );
    return { tool, service };
  };

  it('reads the graph with small defaults, cuts long descriptions and says when it was cut', async () => {
    const { tool, service } = harness();
    const said = parse(
      await tool.getKnowledgeGraph(
        { id: 'kb-1', label: 'Refund' },
        null,
        admin(),
      ),
    );
    expect(service.getGraph).toHaveBeenCalledWith('kb-1', {
      label: 'Refund',
      maxDepth: 2,
      maxNodes: 50,
    });
    expect(said.nodes[0].description).toHaveLength(300);
    expect(said.edges[0]).toEqual({
      from: 'n1',
      to: 'n2',
      keywords: 'money back',
      description: 'returns lead to refunds',
    });
    expect(said.isTruncated).toBe(true);
  });

  it('asks one base by id, with the mode and the count as given', async () => {
    const { tool, service } = harness();
    const said = parse(
      await tool.askKnowledgeBase(
        { id: 'kb-1', query: 'How long?', mode: 'local', topK: 5 },
        null,
        admin(),
      ),
    );
    expect(service.query).toHaveBeenCalledWith('kb-1', 'How long?', 'local', 5);
    expect(said.answer).toBe('Within 30 days.');
  });

  it('names a base that does not exist, and a service that is not set up', async () => {
    const { tool, service } = harness();
    service.query.mockRejectedValue(new NotFoundException('nope'));
    expect(
      textOf(
        await tool.askKnowledgeBase({ id: 'kb-9', query: 'q' }, null, admin()),
      ),
    ).toContain('kb-9 not found');
    const off = harness(false);
    const refused = await off.tool.getKnowledgeGraph(
      { id: 'kb-1', label: 'Refund' },
      null,
      admin(),
    );
    expect(refused.isError).toBe(true);
    expect(off.service.getGraph).not.toHaveBeenCalled();
  });

  it('is not for a User, nor for an agent acting for itself', async () => {
    const { tool, service } = harness();
    for (const caller of [user, plainAgent]) {
      await expect(
        tool.getKnowledgeGraph({ id: 'kb-1', label: 'Refund' }, null, caller()),
      ).rejects.toThrow(ForbiddenException);
      await expect(
        tool.askKnowledgeBase({ id: 'kb-1', query: 'q' }, null, caller()),
      ).rejects.toThrow(ForbiddenException);
    }
    expect(service.getGraph).not.toHaveBeenCalled();
    expect(service.query).not.toHaveBeenCalled();
  });
});

describe('browser: deleting a session with its profile', () => {
  const harness = () => {
    const gateway = { deleteSession: jest.fn().mockResolvedValue(undefined) };
    return { tool: new BrowserTool(gateway as never), gateway };
  };

  it('asks first, and deletes the person’s own session once they said yes', async () => {
    const { tool, gateway } = harness();
    const asked = await tool.remove({ sessionId: 's' }, null, user());
    expect(asked.isError).toBe(true);
    expect(textOf(asked)).toContain('delete the browser session s');
    expect(gateway.deleteSession).not.toHaveBeenCalled();

    const done = await tool.remove(
      { sessionId: 's', confirm: true },
      null,
      user(),
    );
    expect(gateway.deleteSession).toHaveBeenCalledWith('u', 's');
    // The pool keeps the files: the answer must not promise they are erased.
    expect(parse(done)).toEqual({
      ok: true,
      sessionId: 's',
      deleted: true,
      profile: expect.stringContaining('Not opened again'),
    });
  });

  it('needs a signed-in person', async () => {
    const { tool, gateway } = harness();
    await expect(
      tool.remove({ sessionId: 's', confirm: true }, null, plainAgent()),
    ).rejects.toThrow(ForbiddenException);
    expect(gateway.deleteSession).not.toHaveBeenCalled();
  });
});

describe('users: what the User role gets', () => {
  const offer = {
    quota: 1,
    version: null,
    templatesForUsers: 3,
    differing: [],
  };
  const harness = () => {
    const quotas = { roleOffer: jest.fn().mockResolvedValue(offer) };
    return { tool: new AgentQuotaTool(quotas as never), quotas };
  };

  it('is read by the Owner', async () => {
    const { tool } = harness();
    expect(parse(await tool.getRoleOffer({}, null, owner()))).toEqual(offer);
  });

  it('is refused for an Admin, as the route is, and for a User', async () => {
    const { tool, quotas } = harness();
    const said = await tool.getRoleOffer({}, null, admin());
    expect(said.isError).toBe(true);
    expect(textOf(said)).toContain('Only the Owner');
    await expect(tool.getRoleOffer({}, null, user())).rejects.toThrow(
      ForbiddenException,
    );
    expect(quotas.roleOffer).not.toHaveBeenCalled();
  });
});

describe('users: the assistant’s abilities by name', () => {
  const catalog = {
    areas: [
      { key: 'agents', title: 'Agents', order: 1, abilities: [{ name: 'a' }] },
      { key: 'knowledge', title: 'Knowledge', order: 2, abilities: [] },
    ],
    alwaysOn: [{ name: 'z' }],
  };
  const harness = () => {
    const access = { catalog: jest.fn().mockReturnValue(catalog) };
    return new AssistantAccessTool(access as never, {} as never);
  };

  it('lists every area, or the one asked for', () => {
    const tool = harness();
    expect(parse(tool.listAssistantAbilities({}, null, admin()))).toEqual(
      catalog,
    );
    expect(
      parse(tool.listAssistantAbilities({ area: 'agents' }, null, admin())),
    ).toEqual({ areas: [catalog.areas[0]] });
  });

  it('names the areas when the one asked for does not exist, and is not for a User', () => {
    const tool = harness();
    const said = tool.listAssistantAbilities({ area: 'nope' }, null, admin());
    expect(said.isError).toBe(true);
    expect(textOf(said)).toContain('agents, knowledge');
    expect(() => tool.listAssistantAbilities({}, null, user())).toThrow(
      ForbiddenException,
    );
  });
});

describe('tool server: the tools of Ranch by name', () => {
  const tool = new RanchToolsTool({
    getTools: () => [
      {
        metadata: {
          name: 'restart_agent',
          topic: 'agents',
          title: 'Restart',
          description: 'A long text an agent reads.',
        },
      },
      { metadata: { name: 'list_agents', topic: 'agents', title: 'List' } },
      { metadata: { name: 'ask', topic: 'knowledge', title: 'Ask' } },
    ],
  } as never);

  it('lists names, topics and titles, sorted, and never the descriptions', () => {
    const said = parse(tool.listRanchTools({}, null, admin()));
    expect(said.total).toBe(3);
    expect(said.tools.map((t: { name: string }) => t.name)).toEqual([
      'list_agents',
      'restart_agent',
      'ask',
    ]);
    expect(JSON.stringify(said)).not.toContain('A long text');
  });

  it('narrows to one topic, names the topics for a wrong one, and is not for a User', () => {
    expect(
      parse(tool.listRanchTools({ topic: 'knowledge' }, null, admin())).total,
    ).toBe(1);
    const wrong = tool.listRanchTools({ topic: 'nope' }, null, admin());
    expect(wrong.isError).toBe(true);
    expect(textOf(wrong)).toContain('agents, knowledge');
    expect(() => tool.listRanchTools({}, null, user())).toThrow(
      ForbiddenException,
    );
  });
});
