import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import type { Request } from 'express';
import { McpOauthTool } from './mcpOauth.tool';
import type { McpOauthService } from './domain/mcpOauth.service';
import { UserRoleTypes } from '#/user/user/domain';
import { asPerson, asTrustedAgent } from '#/mcp/testing';
import {
  MemoryAgentAccessGateway,
  openAccess,
  usersGateway,
} from '#/user/agentAccess/domain/__fixtures__/agentAccess';
import { AgentAccessService } from '#/user/agentAccess/domain/agentAccess.service';
import { setCallerOwnerOnlyAgent } from '#/mcp/tooling';
import { SUBJECT_NOT_YOURS } from './domain/mcpOauth.service';

const AUTHORIZE_URL =
  'https://auth.provider.test/authorize?client_id=abc&state=xyz';

const request = (roles: UserRoleTypes[], sub = 'agent:agent-ops'): Request =>
  ({
    user: { sub, email: '', roles },
  }) as unknown as Request;

const operator = () => asTrustedAgent(request([UserRoleTypes.Owner]));
const plainAgent = () => asTrustedAgent(request([UserRoleTypes.Agent]));
/** An operator that is a person, not an agent — there is no "self" to connect. */
const humanOperator = () => request([UserRoleTypes.Owner], 'user-1');

function harness() {
  const oauth = {
    start: jest.fn().mockResolvedValue({ authorizeUrl: AUTHORIZE_URL }),
  };
  const tool = new McpOauthTool(
    oauth as unknown as McpOauthService,
    openAccess(),
  );
  return { tool, oauth };
}

/**
 * The Ranch assistant behind the access lists (RANCH-8): it is not among the
 * agents a non-Owner may change, which is what `forChanges` takes out.
 */
function withAssistant(
  adminLists: { agentId: string; list: 'allowed' | 'denied' }[] = [],
) {
  const oauth = {
    start: jest.fn().mockResolvedValue({ authorizeUrl: AUTHORIZE_URL }),
  };
  const lists = new MemoryAgentAccessGateway([
    'agent-ops',
    'agent-b',
    'agent-ranch',
  ]);
  if (adminLists.length) lists.seed('user-a', true, adminLists);
  const access = new AgentAccessService(lists, usersGateway());
  access.attachAssistant({
    assistantId: () => Promise.resolve('agent-ranch'),
    forPerson: () => Promise.resolve({ id: 'agent-ranch', enabled: true }),
  });
  const tool = new McpOauthTool(oauth as unknown as McpOauthService, access);
  return { tool, oauth };
}

const textOf = (result: { content: { text: string }[] }) =>
  result.content[0].text;

describe('McpOauthTool — who may use it', () => {
  it('hides the tool from a plain agent', async () => {
    const { tool } = harness();
    await expect(tool.isListedForRequest(plainAgent())).resolves.toBe(false);
  });

  it('lists it for an operator agent', async () => {
    const { tool } = harness();
    await expect(tool.isListedForRequest(operator())).resolves.toBe(true);
  });

  it('refuses a User the Ranch admin agent is answering, also for their own account (CLEAN-232)', async () => {
    // Stricter than a person tool on purpose: connecting an MCP server is an
    // operator's job, so naming yourself as the subject is not enough.
    const { tool, oauth } = harness();
    const user = () =>
      asPerson(request([UserRoleTypes.Owner]), UserRoleTypes.User, 'user-1');

    await expect(tool.isListedForRequest(user())).resolves.toBe(false);
    await expect(
      tool.startMcpOauth(
        { serverId: 'mcp-1', subject: 'user-1' },
        null,
        user(),
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      tool.startMcpOauth({ serverId: 'mcp-1' }, null, user()),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(oauth.start).not.toHaveBeenCalled();
  });

  // RANCH-8, C11: this used to be allowed. An Admin who connected their own
  // account at a provider under another person's subject had that person's
  // turns run with the Admin's account, and read what they sent there.
  it('refuses an Admin who starts a connection for another user', async () => {
    const { tool, oauth } = harness();
    const admin = asPerson(
      request([UserRoleTypes.Owner]),
      UserRoleTypes.Admin,
      'user-a',
    );

    const result = await tool.startMcpOauth(
      { serverId: 'mcp-1', subject: 'user-7' },
      null,
      admin,
    );

    expect(result.isError).toBe(true);
    expect(textOf(result)).toBe(SUBJECT_NOT_YOURS);
    expect(oauth.start).not.toHaveBeenCalled();
  });

  it('refuses a call from a plain agent even by name', async () => {
    const { tool, oauth } = harness();
    await expect(
      tool.startMcpOauth({ serverId: 'mcp-1' }, null, plainAgent()),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(oauth.start).not.toHaveBeenCalled();
  });
});

describe('McpOauthTool — starting a connect', () => {
  it('connects for the calling agent by default and hands back the URL to open', async () => {
    const { tool, oauth } = harness();
    const text = textOf(
      await tool.startMcpOauth({ serverId: 'mcp-1' }, null, operator()),
    );
    expect(oauth.start).toHaveBeenCalledWith({
      serverId: 'mcp-1',
      agentId: 'agent-ops',
      startedVia: 'tool',
      startedById: null,
    });
    expect(text).toContain(AUTHORIZE_URL);
    expect(text).toContain('"agentId": "agent-ops"');
    expect(text).toContain('browser');
  });

  it('connects for another agent when told which', async () => {
    const { tool, oauth } = harness();
    await tool.startMcpOauth(
      { serverId: 'mcp-1', agentId: 'agent-support' },
      null,
      operator(),
    );
    expect(oauth.start).toHaveBeenCalledWith({
      serverId: 'mcp-1',
      agentId: 'agent-support',
      startedVia: 'tool',
      startedById: null,
    });
  });

  it('asks for an agentId when the operator is a person', async () => {
    const { tool, oauth } = harness();
    const result = await tool.startMcpOauth(
      { serverId: 'mcp-1' },
      null,
      humanOperator(),
    );
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain('agentId');
    expect(oauth.start).not.toHaveBeenCalled();
  });

  it('points a missing server at list_mcp_servers', async () => {
    const { tool, oauth } = harness();
    oauth.start.mockRejectedValue(
      new NotFoundException('MCP server not found'),
    );
    const result = await tool.startMcpOauth(
      { serverId: 'nope' },
      null,
      operator(),
    );
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain('not found');
    expect(textOf(result)).toContain('list_mcp_servers');
  });

  it('tells the model to switch the server to oauth first when it is not', async () => {
    const { tool, oauth } = harness();
    oauth.start.mockRejectedValue(
      new BadRequestException('MCP server is not OAuth-based'),
    );
    const result = await tool.startMcpOauth(
      { serverId: 'mcp-1' },
      null,
      operator(),
    );
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain('update_mcp_server');
  });

  it('lets a non-HTTP failure escape, so the MCP layer reports it as an error', async () => {
    const { tool, oauth } = harness();
    oauth.start.mockRejectedValue(new Error('discovery timed out'));
    await expect(
      tool.startMcpOauth({ serverId: 'mcp-1' }, null, operator()),
    ).rejects.toThrow('discovery timed out');
  });
});

/**
 * RANCH-8, owner decision C11 (FR-019, FR-020): who may start a sign-in,
 * as contracts/tool-server-signin.md tabulates it.
 */
describe('McpOauthTool — who connects what (RANCH-8)', () => {
  const admin = () => {
    const req = asPerson(
      request([UserRoleTypes.Owner], 'agent:agent-ranch'),
      UserRoleTypes.Admin,
      'user-a',
    );
    // What the MCP handler notes for a person who has the assistant.
    setCallerOwnerOnlyAgent(req, { id: 'agent-ranch', name: 'Ranch' }, false);
    return req;
  };
  const owner = () =>
    asPerson(
      request([UserRoleTypes.Owner], 'agent:agent-ranch'),
      UserRoleTypes.Owner,
      'user-owner',
    );
  const OWNER_ONLY = {
    error:
      'Ranch is the Ranch assistant. Only the Owner can restart, stop or change it.',
    reason: 'owner_only',
  };

  it.each([
    ['for the Owner', 'admin'],
    ['for themselves', 'user-a'],
    ['agent-wide', undefined],
    ['for another person', 'user-7'],
  ])(
    'an Admin on the assistant, %s: owner-only, nothing started',
    async (_label, subject) => {
      const { tool, oauth } = withAssistant();
      const result = await tool.startMcpOauth(
        {
          serverId: 'mcp-1',
          agentId: 'agent-ranch',
          ...(subject ? { subject } : {}),
        },
        null,
        admin(),
      );
      expect(JSON.parse(textOf(result))).toEqual(OWNER_ONLY);
      expect(oauth.start).not.toHaveBeenCalled();
    },
  );

  it('an Admin on an agent they manage: their own and agent-wide go, recording who started them', async () => {
    const { tool, oauth } = withAssistant();
    for (const subject of ['user-a', undefined]) {
      const result = await tool.startMcpOauth(
        {
          serverId: 'mcp-1',
          agentId: 'agent-b',
          ...(subject ? { subject } : {}),
        },
        null,
        admin(),
      );
      expect(result.isError).toBeUndefined();
    }
    expect(oauth.start.mock.calls.map((c) => c[0])).toEqual([
      {
        serverId: 'mcp-1',
        agentId: 'agent-b',
        subject: 'user-a',
        startedVia: 'tool',
        startedById: 'user-a',
      },
      {
        serverId: 'mcp-1',
        agentId: 'agent-b',
        startedVia: 'tool',
        startedById: 'user-a',
      },
    ]);
  });

  it('an Admin on an agent they manage, for anybody else or a reserved id: refused', async () => {
    const { tool, oauth } = withAssistant();
    for (const subject of ['user-7', 'admin', 'cron', 'agent:agent-b']) {
      const result = await tool.startMcpOauth(
        { serverId: 'mcp-1', agentId: 'agent-b', subject },
        null,
        admin(),
      );
      expect(textOf(result)).toBe(SUBJECT_NOT_YOURS);
    }
    expect(oauth.start).not.toHaveBeenCalled();
  });

  it('an Admin out of reach of the agent: not found, as before', async () => {
    const { tool, oauth } = withAssistant([
      { agentId: 'agent-ops', list: 'allowed' },
    ]);
    const result = await tool.startMcpOauth(
      { serverId: 'mcp-1', agentId: 'agent-b', subject: 'user-a' },
      null,
      admin(),
    );
    expect(textOf(result)).toMatch(/not found/);
    expect(oauth.start).not.toHaveBeenCalled();
  });

  it('the Owner on the assistant, for anybody: goes', async () => {
    const { tool, oauth } = withAssistant();
    for (const subject of ['admin', 'user-7', undefined]) {
      const result = await tool.startMcpOauth(
        {
          serverId: 'mcp-1',
          agentId: 'agent-ranch',
          ...(subject ? { subject } : {}),
        },
        null,
        owner(),
      );
      expect(result.isError).toBeUndefined();
    }
    expect(oauth.start).toHaveBeenCalledTimes(3);
    expect(oauth.start.mock.calls[0][0]).toMatchObject({
      startedVia: 'tool',
      startedById: 'user-owner',
    });
  });
});
