import { ForbiddenException } from '@nestjs/common';
import type { Request } from 'express';
import { asGuest, asPerson, asTrustedAgent } from '#/mcp/testing';
import type { ToolResult } from '#/mcp/tooling';
import { UserRoleTypes } from '#/user/user/domain';
import { McpConnectionTool } from './mcpConnection.tool';
import type { McpConnectionService } from './domain/mcpConnection.service';
import type { IMcpConnectionData } from './domain/mcpConnection.types';

/**
 * The "Connect a client" page from the chat (RANCH-121). A connection acts
 * as its account, so what matters here: a person reaches only their own, the
 * Owner's two tools are the Owner's whoever the assistant is answering,
 * nothing is removed without a yes, and no result carries a key or a hash.
 */
const SENTINEL = 'SENTINEL-KEY-OR-HASH';

const row = (id: string, userId: string, label: string): IMcpConnectionData =>
  ({
    id,
    userId,
    label,
    prefix: 'x9Qz',
    lastUsedAt: null,
    expiresAt: new Date('2027-03-28T00:00:00.000Z'),
    createdAt: new Date('2026-12-28T00:00:00.000Z'),
    // What a careless gateway might hand back: the tool must not pass it on.
    keyHash: SENTINEL,
    key: SENTINEL,
  }) as unknown as IMcpConnectionData;

/** The assistant's own token carries Owner; who the call is for is the party. */
const assistant = (): Request =>
  ({
    user: { sub: 'agent:agent-ops', email: '', roles: [UserRoleTypes.Owner] },
  }) as unknown as Request;

function harness() {
  const rows = new Map(
    [
      row('mcpconn-1', 'user-1', 'Laptop'),
      row('mcpconn-2', 'user-2', 'Somebody else’s'),
    ].map((r) => [r.id, r]),
  );
  const remove = jest.fn((id: string) => {
    rows.delete(id);
    return Promise.resolve();
  });
  const service = {
    listOwn: (userId: string) =>
      Promise.resolve([...rows.values()].filter((r) => r.userId === userId)),
    listAll: () => Promise.resolve([...rows.values()]),
    findOwn: (userId: string, id: string) => {
      const found = rows.get(id);
      return Promise.resolve(found && found.userId === userId ? found : null);
    },
    findAny: (id: string) => Promise.resolve(rows.get(id) ?? null),
    remove,
  } as unknown as McpConnectionService;
  return { tool: new McpConnectionTool(service), remove };
}

const read = (result: ToolResult): Record<string, unknown> =>
  JSON.parse((result.content[0] as { text: string }).text) as Record<
    string,
    unknown
  >;

describe('a person’s own connections', () => {
  it('lists their own and nobody else’s, without a key or a hash', async () => {
    const { tool } = harness();
    const result = await tool.listMine(
      {},
      null,
      asPerson(assistant(), UserRoleTypes.User, 'user-1'),
    );

    const text = JSON.stringify(read(result));
    expect(text).toContain('Laptop');
    expect(text).not.toContain('Somebody else');
    expect(text).not.toContain(SENTINEL);
  });

  it('asks before it revokes, and touches nothing until then', async () => {
    const { tool, remove } = harness();
    const person = asPerson(assistant(), UserRoleTypes.User, 'user-1');

    const asked = await tool.revokeMine({ id: 'mcpconn-1' }, null, person);
    expect(JSON.stringify(asked)).toContain('confirm: true');
    expect(remove).not.toHaveBeenCalled();

    const done = await tool.revokeMine(
      { id: 'mcpconn-1', confirm: true },
      null,
      person,
    );
    expect(read(done).ok).toBe(true);
    expect(remove).toHaveBeenCalledWith('mcpconn-1');
  });

  it('answers somebody else’s connection as one that does not exist', async () => {
    const { tool, remove } = harness();
    const result = await tool.revokeMine(
      { id: 'mcpconn-2', confirm: true },
      null,
      asPerson(assistant(), UserRoleTypes.Admin, 'user-1'),
    );

    expect(String(read(result).error)).toContain('not found');
    expect(remove).not.toHaveBeenCalled();
  });

  it('needs a person: the assistant on its own and a visitor have none', async () => {
    const { tool } = harness();
    for (const nobody of [asTrustedAgent(assistant()), asGuest(assistant())]) {
      await expect(tool.listMine({}, null, nobody)).rejects.toBeInstanceOf(
        ForbiddenException,
      );
    }
  });
});

describe('everybody’s connections', () => {
  it('are the Owner’s to list, with the account each acts as', async () => {
    const { tool } = harness();
    const result = await tool.listAll(
      {},
      null,
      asPerson(assistant(), UserRoleTypes.Owner, 'owner-1'),
    );

    const text = JSON.stringify(read(result));
    expect(text).toContain('user-1');
    expect(text).toContain('user-2');
    expect(text).not.toContain(SENTINEL);
  });

  it('are refused to an Admin and a User, though the assistant’s token carries Owner', async () => {
    const { tool, remove } = harness();
    for (const role of [UserRoleTypes.Admin, UserRoleTypes.User]) {
      const person = asPerson(assistant(), role, 'user-1');
      await expect(tool.listAll({}, null, person)).rejects.toBeInstanceOf(
        ForbiddenException,
      );
      await expect(
        tool.revokeAny({ id: 'mcpconn-2', confirm: true }, null, person),
      ).rejects.toBeInstanceOf(ForbiddenException);
    }
    expect(remove).not.toHaveBeenCalled();
  });

  it('asks the Owner before it revokes', async () => {
    const { tool, remove } = harness();
    const owner = asPerson(assistant(), UserRoleTypes.Owner, 'owner-1');

    await tool.revokeAny({ id: 'mcpconn-2' }, null, owner);
    expect(remove).not.toHaveBeenCalled();

    await tool.revokeAny({ id: 'mcpconn-2', confirm: true }, null, owner);
    expect(remove).toHaveBeenCalledWith('mcpconn-2');
  });
});
