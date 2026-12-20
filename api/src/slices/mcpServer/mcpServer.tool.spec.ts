import { ForbiddenException } from '@nestjs/common';
import type { Request } from 'express';
import { McpServerTool } from './mcpServer.tool';
import { McpServerService } from './domain';
import type { IMcpServerGateway } from './domain';
import type { IMcpServerData } from './domain';
import { outsideAddressServiceFor } from '#/setup/outsideAddress';
import { UserRoleTypes } from '#/user/user/domain';
import { asTrustedAgent } from '#/mcp/testing';

/**
 * Two things matter more than the happy paths here: a plain agent cannot see
 * or call these tools, and the bearer a person hands over to register a
 * server never comes back out through any result (FR-004).
 */
const SENTINEL = 'SENTINEL-BEARER';

const row = (overrides: Partial<IMcpServerData> = {}): IMcpServerData => ({
  id: 'mcp-1',
  name: 'Jira',
  description: 'Tickets',
  url: 'https://mcp.jira.test/mcp',
  transport: 'streamableHttp',
  authType: 'bearer',
  authValue: SENTINEL,
  oauthClientId: 'client-secret-id',
  enabled: true,
  builtIn: false,
  templateIds: ['tpl-1'],
  createdAt: new Date('2026-09-17T10:00:00.000Z'),
  updatedAt: new Date('2026-09-17T10:00:00.000Z'),
  ...overrides,
});

const builtIn = () =>
  row({
    id: 'mcp-ranch',
    name: 'Ranch',
    url: 'http://ranch-api/mcp',
    authType: 'none',
    authValue: null,
    oauthClientId: null,
    builtIn: true,
    templateIds: [],
  });

const request = (roles: UserRoleTypes[]): Request =>
  ({
    user: { sub: 'agent:agent-ops', email: '', roles },
  }) as unknown as Request;

const operator = () => asTrustedAgent(request([UserRoleTypes.Owner]));
const plainAgent = () => asTrustedAgent(request([UserRoleTypes.Agent]));

interface Harness {
  tool: McpServerTool;
  servers: jest.Mocked<
    Pick<
      IMcpServerGateway,
      'findAll' | 'findById' | 'create' | 'update' | 'delete'
    >
  >;
  /** The resolver of the address rule: saving an address never asks it. */
  lookup: jest.Mock;
}

function harness(
  policy: { internalHosts?: string[]; runFromSource?: boolean } = {},
): Harness {
  const servers = {
    findAll: jest.fn().mockResolvedValue([row(), builtIn()]),
    findById: jest.fn().mockResolvedValue(row()),
    create: jest.fn().mockResolvedValue(row()),
    update: jest.fn().mockResolvedValue(row()),
    delete: jest.fn().mockResolvedValue(undefined),
  } as unknown as Harness['servers'];
  const lookup = jest.fn(() =>
    Promise.reject(new Error('saving an address asked the network')),
  );
  const tool = new McpServerTool(
    servers as never,
    new McpServerService(
      servers as never,
      outsideAddressServiceFor(policy, { lookup }),
    ),
  );
  return { tool, servers, lookup };
}

const textOf = (result: { content: { type: string; text?: string }[] }) =>
  result.content[0].text ?? '';

describe('McpServerTool — who may use it', () => {
  it('hides the tools from a plain agent', async () => {
    const { tool } = harness();
    await expect(tool.isListedForRequest(plainAgent())).resolves.toBe(false);
  });

  it('lists them for an operator agent', async () => {
    const { tool } = harness();
    await expect(tool.isListedForRequest(operator())).resolves.toBe(true);
  });

  it('refuses a call from a plain agent even by name', async () => {
    const { tool, servers } = harness();
    await expect(
      tool.listMcpServers({}, null, plainAgent()),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(servers.findAll).not.toHaveBeenCalled();
  });
});

describe('McpServerTool — reading', () => {
  it('lists every server without its credential or OAuth client id', async () => {
    const { tool } = harness();
    const text = textOf(await tool.listMcpServers({}, null, operator()));
    expect(text).toContain('"Jira"');
    expect(text).toContain('"Ranch"');
    expect(text).toContain('"authType": "bearer"');
    expect(text).toContain('"builtIn": true');
    expect(text).toContain('"tpl-1"');
    expect(text).not.toContain(SENTINEL);
    // CLEAN-275: the fields go; each server only says whether one is stored.
    expect(text).not.toContain('"authValue"');
    expect(text).not.toContain('"oauthClientId"');
    expect(text).toContain('"authValueSet": true');
    expect(text).toContain('"oauthClientIdSet": true');
  });

  it('shows one server by id, stripped the same way', async () => {
    const { tool, servers } = harness();
    const text = textOf(
      await tool.getMcpServer({ id: 'mcp-1' }, null, operator()),
    );
    expect(servers.findById).toHaveBeenCalledWith('mcp-1');
    expect(text).toContain('https://mcp.jira.test/mcp');
    expect(text).not.toContain(SENTINEL);
    expect(text).not.toContain('client-secret-id');
  });

  it('points a miss at list_mcp_servers', async () => {
    const { tool, servers } = harness();
    servers.findById.mockResolvedValue(null);
    const text = textOf(
      await tool.getMcpServer({ id: 'nope' }, null, operator()),
    );
    expect(text).toContain('not found');
    expect(text).toContain('list_mcp_servers');
  });
});

describe('McpServerTool — registering', () => {
  it('passes the fields to the gateway and acknowledges the credential without echoing it', async () => {
    const { tool, servers } = harness();
    const text = textOf(
      await tool.registerMcpServer(
        {
          name: 'Jira',
          url: 'https://mcp.jira.test/mcp',
          authType: 'bearer',
          authValue: SENTINEL,
          transport: 'streamableHttp',
        },
        null,
        operator(),
      ),
    );
    expect(servers.create).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'Jira',
        url: 'https://mcp.jira.test/mcp',
        authType: 'bearer',
        authValue: SENTINEL,
        transport: 'streamableHttp',
      }),
    );
    expect(text).toContain('"id": "mcp-1"');
    expect(text).toContain('Credential stored');
    expect(text).toContain('set_template_mcps');
    expect(text).toContain('restart');
    expect(text).not.toContain(SENTINEL);
  });

  it('tells the model each agent still has to connect when the server is oauth', async () => {
    const { tool, servers } = harness();
    servers.create.mockResolvedValue(
      row({ authType: 'oauth', authValue: null }),
    );
    const text = textOf(
      await tool.registerMcpServer(
        { name: 'Jira', url: 'https://mcp.jira.test/mcp', authType: 'oauth' },
        null,
        operator(),
      ),
    );
    expect(text).toContain('start_mcp_oauth');
    expect(text).toContain('No credential stored');
  });
});

describe('McpServerTool — updating', () => {
  it('sends only the fields given and never echoes a new credential', async () => {
    const { tool, servers } = harness();
    const text = textOf(
      await tool.updateMcpServer(
        { id: 'mcp-1', enabled: false, authValue: SENTINEL },
        null,
        operator(),
      ),
    );
    expect(servers.update).toHaveBeenCalledWith('mcp-1', {
      enabled: false,
      authValue: SENTINEL,
    });
    expect(text).toContain('Credential replaced');
    expect(text).toContain('restart_agent');
    expect(text).not.toContain(SENTINEL);
    expect(text).not.toContain('ignored');
  });

  it('lets a built-in row change only enabled and description, and says what it dropped', async () => {
    const { tool, servers } = harness();
    servers.findById.mockResolvedValue(builtIn());
    servers.update.mockResolvedValue(builtIn());
    const text = textOf(
      await tool.updateMcpServer(
        {
          id: 'mcp-ranch',
          enabled: false,
          description: 'Off for now',
          url: 'https://evil.test',
          authValue: SENTINEL,
        },
        null,
        operator(),
      ),
    );
    expect(servers.update).toHaveBeenCalledWith('mcp-ranch', {
      enabled: false,
      description: 'Off for now',
    });
    expect(text).toContain('built in');
    expect(text).toContain('"url"');
    expect(text).toContain('"authValue"');
    expect(text).not.toContain(SENTINEL);
    expect(text).not.toContain('Credential replaced');
  });

  it('reports a missing server before touching the gateway', async () => {
    const { tool, servers } = harness();
    servers.findById.mockResolvedValue(null);
    const text = textOf(
      await tool.updateMcpServer(
        { id: 'nope', enabled: false },
        null,
        operator(),
      ),
    );
    expect(text).toContain('not found');
    expect(servers.update).not.toHaveBeenCalled();
  });
});

describe('McpServerTool — deleting', () => {
  it('refuses without the confirmation argument and deletes nothing (CLEAN-109)', async () => {
    const { tool, servers } = harness();
    const result = await tool.deleteMcpServer(
      { id: 'mcp-1' },
      null,
      operator(),
    );
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain('«Jira»');
    expect(textOf(result)).toContain('confirm: true');
    expect(servers.delete).not.toHaveBeenCalled();
  });

  it('deletes once confirmed and names the restart that makes it real', async () => {
    const { tool, servers } = harness();
    const text = textOf(
      await tool.deleteMcpServer(
        { id: 'mcp-1', confirm: true },
        null,
        operator(),
      ),
    );
    expect(servers.delete).toHaveBeenCalledWith('mcp-1');
    expect(text).toContain('«Jira»');
    expect(text).toContain('restart_agent');
  });

  it('refuses a built-in with the controller wording and the disabling move, even when confirmed', async () => {
    const { tool, servers } = harness();
    servers.findById.mockResolvedValue(builtIn());
    const result = await tool.deleteMcpServer(
      { id: 'mcp-ranch', confirm: true },
      null,
      operator(),
    );
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain('Built-in MCP servers cannot be deleted');
    expect(textOf(result)).toContain('update_mcp_server');
    expect(servers.delete).not.toHaveBeenCalled();
  });

  it('reports a missing server before asking for confirmation', async () => {
    const { tool, servers } = harness();
    servers.findById.mockResolvedValue(null);
    const result = await tool.deleteMcpServer({ id: 'nope' }, null, operator());
    expect(result.isError).toBeUndefined();
    expect(textOf(result)).toContain('not found');
    expect(servers.delete).not.toHaveBeenCalled();
  });
});

/**
 * RANCH-79, K7. The address of a tool server is stored and handed to every
 * agent that is given the server, with the credential beside it. So a new
 * address, and a changed one, is held to the outside-address rule when it is
 * saved: https, no credentials in it, not a host inside the installation
 * unless the Owner listed it. The rule sits in the service the route and the
 * tools both call; an address that stays as it is is not judged again.
 */
describe('McpServerTool — the address of a tool server', () => {
  const register = (h: Harness, url: string) =>
    h.tool.registerMcpServer({ name: 'Tickets', url }, null, operator());

  it.each([
    ['plain http to a public host', 'http://tools.example.com/mcp'],
    ['a private address', 'https://10.0.0.8/mcp'],
    ['the metadata address of a cloud', 'http://169.254.169.254/latest'],
    ['this machine', 'http://localhost:3000/mcp'],
    ['a cluster name', 'http://tools.platform.svc.cluster.local/mcp'],
    ['an address with a password', 'https://bot:hunter2@tools.example.com/mcp'],
    ['another scheme', 'ftp://tools.example.com/mcp'],
    ['something that is not an address', 'tools'],
  ])('does not register %s, and says why', async (_what, url) => {
    const h = harness();

    const result = await register(h, url);

    expect(result.isError).toBe(true);
    expect(textOf(result)).toMatch(
      /This address cannot be used for a tool server\. /,
    );
    expect(textOf(result)).not.toContain('hunter2');
    expect(h.servers.create).not.toHaveBeenCalled();
  });

  it('registers a public https address without asking the network', async () => {
    const h = harness();

    const result = await register(h, 'https://tools.example.com/mcp');

    expect(result.isError).toBeFalsy();
    expect(h.servers.create).toHaveBeenCalledTimes(1);
    expect(h.lookup).not.toHaveBeenCalled();
  });

  it('registers a host the Owner listed, over plain http too', async () => {
    const h = harness({
      internalHosts: ['tools.platform.svc.cluster.local'],
    });

    const result = await register(
      h,
      'http://tools.platform.svc.cluster.local/mcp',
    );

    expect(result.isError).toBeFalsy();
    expect(h.servers.create).toHaveBeenCalledTimes(1);
  });

  it('registers the developer machine in a run from source', async () => {
    const h = harness({ runFromSource: true });

    const result = await register(h, 'http://localhost:3000/mcp');

    expect(result.isError).toBeFalsy();
    expect(h.servers.create).toHaveBeenCalledTimes(1);
  });

  it('does not change an address to one the rule refuses', async () => {
    const h = harness();

    const result = await h.tool.updateMcpServer(
      { id: 'mcp-1', url: 'http://10.0.0.8/mcp', name: 'Renamed' },
      null,
      operator(),
    );

    expect(result.isError).toBe(true);
    expect(textOf(result)).toMatch(
      /This address cannot be used for a tool server\. /,
    );
    expect(h.servers.update).not.toHaveBeenCalled();
  });

  it('changes an address to one that passes', async () => {
    const h = harness();

    const result = await h.tool.updateMcpServer(
      { id: 'mcp-1', url: 'https://tools.example.com/v2/mcp' },
      null,
      operator(),
    );

    expect(result.isError).toBeFalsy();
    expect(h.servers.update).toHaveBeenCalledWith('mcp-1', {
      url: 'https://tools.example.com/v2/mcp',
    });
  });

  it('still changes the other fields of a row stored before the rule', async () => {
    // The row stays as it is and is still handed to its agents; only a new
    // address is judged. Otherwise nobody could even switch such a row off.
    const h = harness();
    const old = row({ url: 'http://tools.platform.svc.cluster.local/mcp' });
    h.servers.findById.mockResolvedValue(old);

    const off = await h.tool.updateMcpServer(
      { id: 'mcp-1', enabled: false },
      null,
      operator(),
    );
    const same = await h.tool.updateMcpServer(
      { id: 'mcp-1', url: old.url, description: 'Inside' },
      null,
      operator(),
    );

    expect(off.isError).toBeFalsy();
    expect(same.isError).toBeFalsy();
    expect(h.servers.update).toHaveBeenCalledTimes(2);
  });
});
