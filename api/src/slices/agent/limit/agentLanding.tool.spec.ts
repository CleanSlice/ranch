import 'reflect-metadata';
import type { Request } from 'express';
import {
  MCP_TOOL_METADATA_KEY,
  ToolTopics,
  toolAudienceOf,
} from '#/mcp/decorators';
import type { ToolMetadata } from '#/mcp/decorators';
import { toolMetadataProblems } from '#/mcp/services/mcp-registry.service';
import type { IAgentGateway } from '#/agent/agent/domain';
import { UserRoleTypes } from '#/user/user/domain';
import { AgentLimitTool } from './agentLimit.tool';
import type { AgentLimitService } from './domain';
import { asTrustedAgent, asPerson } from '#/mcp/testing';
import { permissionOver } from '#/agent/agent/domain/__fixtures__/agentPermission';
import { openAccess } from '#/user/agentAccess/domain/__fixtures__/agentAccess';

/**
 * `set_landing_agent` (RANCH-53): the chat can choose the landing's demo
 * agent the way the Access block does, and no more. Taking the landing from
 * another agent needs a yes that names it; a private agent is refused; an
 * agent the caller cannot manage keeps its place.
 */
interface IRow {
  id: string;
  name: string;
  isPublic: boolean;
  isFeatured: boolean;
  isAdmin: boolean;
  allowedOrigins: string[];
  createdById: string | null;
}

// By key, as agentLimit.tool.spec.ts reads its methods: a method taken off
// the prototype by name trips unbound-method.
const METHOD = 'setLandingAgent' as const;

const row = (id: string, name: string, over: Partial<IRow> = {}): IRow => ({
  id,
  name,
  isPublic: true,
  isFeatured: false,
  isAdmin: false,
  allowedOrigins: ['https://ranch.example.com'],
  createdById: null,
  ...over,
});

function harness(rows: IRow[]) {
  const agents = {
    findById: jest.fn((id: string) =>
      Promise.resolve(rows.find((r) => r.id === id) ?? null),
    ),
    findAll: jest.fn(() => Promise.resolve(rows)),
    update: jest.fn((id: string, data: Record<string, unknown>) =>
      Promise.resolve({ ...rows.find((r) => r.id === id), ...data }),
    ),
  };
  const tool = new AgentLimitTool(
    {} as unknown as AgentLimitService,
    agents as unknown as IAgentGateway,
    permissionOver(agents),
    openAccess(),
  );
  return { tool, agents };
}

const request = (sub: string, roles: UserRoleTypes[]): Request =>
  ({ user: { sub, email: '', roles } }) as unknown as Request;
const operator = () =>
  asTrustedAgent(request('agent:agent-ops', [UserRoleTypes.Owner]));
const adminPerson = () =>
  asPerson(
    request('agent:agent-ops', [UserRoleTypes.Owner]),
    UserRoleTypes.Admin,
    'user-2',
  );

const jsonOf = (result: { content: { text: string }[] }) =>
  JSON.parse(result.content[0].text) as Record<string, unknown>;

describe('set_landing_agent — what the Tools panel needs', () => {
  it('has a topic, a title, a template and the metadata the API boots with', () => {
    const metadata = Reflect.getMetadata(
      MCP_TOOL_METADATA_KEY,
      AgentLimitTool.prototype[METHOD],
    ) as ToolMetadata;
    expect(metadata.name).toBe('set_landing_agent');
    expect(metadata.topic).toBe(ToolTopics.Agents);
    expect(metadata.template).toContain('«');
    expect(toolMetadataProblems(metadata)).toEqual([]);
  });
});

describe('set_landing_agent', () => {
  it('puts a public agent on an empty landing without asking', async () => {
    const { tool, agents } = harness([row('agent-a', 'Demo')]);

    const result = await tool.setLandingAgent(
      { agent: 'Demo' },
      null,
      operator(),
    );

    expect(result.isError).toBeUndefined();
    expect(agents.update).toHaveBeenCalledWith('agent-a', { isFeatured: true });
    expect(jsonOf(result)).toMatchObject({
      isLandingAgent: true,
      replaced: null,
    });
  });

  it('asks before taking the landing from another agent, naming it, and writes nothing', async () => {
    const { tool, agents } = harness([
      row('agent-a', 'Demo'),
      row('agent-b', 'Shop', { isFeatured: true }),
    ]);

    for (const confirm of [undefined, false]) {
      const result = await tool.setLandingAgent(
        { agent: 'agent-a', confirm },
        null,
        operator(),
      );
      expect(result.isError).toBe(true);
      expect(result.content[0].text).toContain('confirm: true');
      expect(result.content[0].text).toContain('«Shop»');
    }
    expect(agents.update).not.toHaveBeenCalled();
  });

  it('replaces the agent on the landing once confirmed, and says which', async () => {
    const { tool, agents } = harness([
      row('agent-a', 'Demo'),
      row('agent-b', 'Shop', { isFeatured: true }),
    ]);

    const result = await tool.setLandingAgent(
      { agent: 'agent-a', confirm: true },
      null,
      operator(),
    );

    expect(agents.update).toHaveBeenCalledTimes(1);
    expect(agents.update).toHaveBeenCalledWith('agent-a', { isFeatured: true });
    expect(jsonOf(result).replaced).toEqual({
      agentId: 'agent-b',
      agentName: 'Shop',
    });
  });

  it('refuses a private agent and writes nothing', async () => {
    const { tool, agents } = harness([
      row('agent-a', 'Demo', { isPublic: false }),
    ]);

    const result = await tool.setLandingAgent(
      { agent: 'agent-a', confirm: true },
      null,
      operator(),
    );

    expect(jsonOf(result).code).toBe('FEATURED_NEEDS_PUBLIC');
    expect(agents.update).not.toHaveBeenCalled();
  });

  it('refuses to take the landing from an agent the caller cannot manage', async () => {
    const { tool, agents } = harness([
      row('agent-a', 'Demo', { createdById: 'user-2' }),
      row('agent-ranch', 'Ranch', { isFeatured: true, isAdmin: true }),
    ]);

    const result = await tool.setLandingAgent(
      { agent: 'agent-a', confirm: true },
      null,
      adminPerson(),
    );

    expect(jsonOf(result).code).toBe('FEATURED_HELD_ELSEWHERE');
    expect(agents.update).not.toHaveBeenCalled();
  });

  it('takes an agent off the landing', async () => {
    const { tool, agents } = harness([
      row('agent-a', 'Demo', { isFeatured: true }),
    ]);

    const result = await tool.setLandingAgent(
      { agent: 'agent-a', featured: false },
      null,
      operator(),
    );

    expect(agents.update).toHaveBeenCalledWith('agent-a', {
      isFeatured: false,
    });
    expect(jsonOf(result).isLandingAgent).toBe(false);
  });

  it('says when the landing cannot reach the agent: no allowed origin', async () => {
    const { tool } = harness([row('agent-a', 'Demo', { allowedOrigins: [] })]);

    const result = await tool.setLandingAgent(
      { agent: 'agent-a' },
      null,
      operator(),
    );

    expect(String(jsonOf(result).message)).toContain('no allowed origin');
  });

  it('returns names, ids and flags, never the agent record', async () => {
    const { tool } = harness([
      row('agent-a', 'Demo'),
      row('agent-b', 'Shop', { isFeatured: true }),
    ]);

    const result = jsonOf(
      await tool.setLandingAgent(
        { agent: 'agent-a', confirm: true },
        null,
        operator(),
      ),
    );

    expect(Object.keys(result).sort()).toEqual(
      [
        'agentId',
        'agentName',
        'isLandingAgent',
        'isPublic',
        'message',
        'ok',
        'replaced',
      ].sort(),
    );
  });
});

describe('set_landing_agent — who may call it', () => {
  it('refuses a User even on an agent they created: the landing is the installation’s', async () => {
    const { tool, agents } = harness([
      row('agent-a', 'Demo', { createdById: 'user-9' }),
    ]);
    const user = asPerson(
      request('agent:agent-ops', [UserRoleTypes.Owner]),
      UserRoleTypes.User,
      'user-9',
    );

    await expect(
      tool.setLandingAgent({ agent: 'agent-a', confirm: true }, null, user),
    ).rejects.toThrow();
    expect(agents.update).not.toHaveBeenCalled();
  });

  it('is not a manage-agent tool: its audience is the operators’', () => {
    expect(
      toolAudienceOf(AgentLimitTool, AgentLimitTool.prototype[METHOD]),
    ).toBe('admin');
  });
});
