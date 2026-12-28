import { Injectable, Logger } from '@nestjs/common';
import { Request } from 'express';
import { z } from 'zod';
import { Tool, ToolAudience, ToolTopics } from '#mcp';
import {
  CONFIRM_SENTENCE,
  confirmed,
  ok,
  requireOwner,
  requirePerson,
  type ToolResult,
} from '#/mcp/tooling';
import { McpConnectionService } from './domain/mcpConnection.service';
import type { IMcpConnectionData } from './domain/mcpConnection.types';

/**
 * A row as a tool result, field by field: never the key, never its hash.
 * `expired` is said outright, so the model does not compare dates.
 */
function toToolConnection(row: IMcpConnectionData, now = new Date()) {
  return {
    id: row.id,
    label: row.label,
    keyEndsWith: row.prefix,
    createdAt: row.createdAt.toISOString(),
    lastUsedAt: row.lastUsedAt ? row.lastUsedAt.toISOString() : null,
    expiresAt: row.expiresAt.toISOString(),
    expired: row.expiresAt.getTime() <= now.getTime(),
  };
}

const CREATED_IN_THE_CONSOLE =
  'A connection is created in the console only, on the "Connect a client" ' +
  'page: its key is shown there once, and a key said in a chat would stay ' +
  'in the conversation. Do not offer to create one here.';

/**
 * The "Connect a client" page from the chat (RANCH-121): a person's own MCP
 * clients, and for the Owner everybody's. Listing and revoking only.
 * Creating a connection has no tool on purpose (`CREATED_IN_THE_CONSOLE`).
 *
 * The person is the party the call is made for (`requirePerson`), never an
 * argument: no tool here names another account for anybody but the Owner.
 */
@ToolAudience('person')
@Injectable()
export class McpConnectionTool {
  private readonly logger = new Logger(McpConnectionTool.name);

  constructor(private readonly service: McpConnectionService) {}

  @Tool({
    name: 'list_my_mcp_connections',
    topic: ToolTopics.UsersKeys,
    effect: 'read',
    title: 'List my connected clients',
    template: 'Which clients have I connected to Ranch?',
    description:
      'The MCP clients the person connected to this Ranch with a personal ' +
      'key: label, the last characters of the key, when it was created, ' +
      'last used and when it ends, and `expired` when its term has run ' +
      'out. Never a key. ' +
      CREATED_IN_THE_CONSOLE,
    parameters: z.object({}),
  })
  async listMine(
    _args: Record<string, never>,
    _context: unknown,
    httpRequest: Request,
  ): Promise<ToolResult> {
    const { userId } = requirePerson(httpRequest);
    const rows = await this.service.listOwn(userId);
    return ok({ connections: rows.map((row) => toToolConnection(row)) });
  }

  @Tool({
    name: 'revoke_my_mcp_connection',
    topic: ToolTopics.UsersKeys,
    effect: 'write',
    title: 'Revoke one of my connected clients',
    template: 'Disconnect my client «label»',
    destructive: true,
    description:
      'Remove one of the person’s own client connections. The client stops ' +
      'at its next request and cannot be restored: the person would create ' +
      'a new connection in the console. Takes the id; ' +
      'list_my_mcp_connections turns a label into one. ' +
      CONFIRM_SENTENCE,
    parameters: z.object({
      id: z
        .string()
        .describe('Connection id, e.g. mcpconn-… (list_my_mcp_connections)'),
      confirm: z
        .boolean()
        .describe('Set true only after the person confirmed in the chat.'),
    }),
  })
  async revokeMine(
    args: { id: string; confirm?: boolean },
    _context: unknown,
    httpRequest: Request,
  ): Promise<ToolResult> {
    const { userId } = requirePerson(httpRequest);
    const found = await this.service.findOwn(userId, args.id);
    if (!found) {
      return ok({
        error: `Connection ${args.id} not found — call list_my_mcp_connections to find the id`,
      });
    }
    const refusal = confirmed(
      args,
      `disconnect your client «${found.label}» (key ending …${found.prefix}) — it stops working at its next request`,
    );
    if (refusal) return refusal;
    await this.service.remove(found.id);
    this.logger.log(`Client connection revoked through MCP: id=${found.id}`);
    return ok({
      ok: true,
      id: found.id,
      note: `«${found.label}» is disconnected. A new connection is created on the "Connect a client" page of the console.`,
    });
  }

  @ToolAudience('owner')
  @Tool({
    name: 'list_mcp_connections',
    topic: ToolTopics.UsersKeys,
    effect: 'read',
    title: 'List everybody’s connected clients',
    template: 'Who has connected their own clients to Ranch?',
    description:
      'Every account’s MCP client connections, for the Owner: the account ' +
      'id (`userId`; list_users names it), label, the last characters of ' +
      'the key, created, last used, when it ends, and `expired`. Never a ' +
      'key. A connection acts as its account as it is at each request, so ' +
      'lowering a role or disabling an account already limits it.',
    parameters: z.object({}),
  })
  async listAll(
    _args: Record<string, never>,
    _context: unknown,
    httpRequest: Request,
  ): Promise<ToolResult> {
    requireOwner(httpRequest);
    const rows = await this.service.listAll();
    return ok({
      connections: rows.map((row) => ({
        userId: row.userId,
        ...toToolConnection(row),
      })),
    });
  }

  @ToolAudience('owner')
  @Tool({
    name: 'revoke_mcp_connection',
    topic: ToolTopics.UsersKeys,
    effect: 'write',
    title: 'Revoke anybody’s connected client',
    template: 'Disconnect the client «label» of «person»',
    destructive: true,
    description:
      'Remove any account’s client connection, for the Owner. The client ' +
      'stops at its next request and cannot be restored. Takes the id; ' +
      'list_mcp_connections has them. ' +
      CONFIRM_SENTENCE,
    parameters: z.object({
      id: z
        .string()
        .describe('Connection id, e.g. mcpconn-… (list_mcp_connections)'),
      confirm: z
        .boolean()
        .describe('Set true only after the person confirmed in the chat.'),
    }),
  })
  async revokeAny(
    args: { id: string; confirm?: boolean },
    _context: unknown,
    httpRequest: Request,
  ): Promise<ToolResult> {
    requireOwner(httpRequest);
    const found = await this.service.findAny(args.id);
    if (!found) {
      return ok({
        error: `Connection ${args.id} not found — call list_mcp_connections to find the id`,
      });
    }
    const refusal = confirmed(
      args,
      `disconnect the client «${found.label}» (key ending …${found.prefix}) of account ${found.userId} — it stops working at its next request`,
    );
    if (refusal) return refusal;
    await this.service.remove(found.id);
    this.logger.log(
      `Client connection revoked through MCP by the Owner: id=${found.id}`,
    );
    return ok({ ok: true, id: found.id, userId: found.userId });
  }
}
