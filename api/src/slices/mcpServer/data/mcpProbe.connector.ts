import { Injectable } from '@nestjs/common';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { OutsideAddressService } from '#/setup/outsideAddress';
import {
  IMcpProbeConnector,
  McpProbeHttpError,
  type IMcpProbeHandshake,
  type McpProbeHeaders,
} from '../domain/mcpProbe.types';
import type { McpServerTransportTypes } from '../domain/mcpServer.types';
import { probeTransport } from './mcpProbe.transport';

/** One handshake plus tools/list may not take longer than this. */
const HANDSHAKE_TIMEOUT_MS = 10_000;

const CLIENT_INFO = { name: 'ranch-probe', version: '1.0.0' };

/**
 * The MCP SDK's client, speaking the two transports the runtime speaks
 * (`setup/mcp/data/mcp.gateway.ts`), so "the probe says reachable" and "the
 * agent can connect" mean the same thing. No auth provider: a probe never
 * runs an OAuth flow — a 401 is the finding, not an obstacle.
 *
 * The transports are the probe's own (`mcpProbe.transport.ts`), not the
 * SDK's: every request of a handshake goes through the outside-address
 * rule's fetch, so it is made at an address the rule checked for that
 * request, or not at all (RANCH-79). The service checks the address once
 * before this; what is held here is everything after that check.
 */
@Injectable()
export class McpProbeConnector extends IMcpProbeConnector {
  constructor(private readonly outside: OutsideAddressService) {
    super();
  }

  async handshake(
    url: string,
    transport: McpServerTransportTypes,
    headers: McpProbeHeaders,
  ): Promise<IMcpProbeHandshake> {
    const wire = probeTransport(new URL(url), transport, headers, this.outside);

    const client = new Client(CLIENT_INFO);
    try {
      await withTimeout(client.connect(wire), HANDSHAKE_TIMEOUT_MS);
      const listed = await withTimeout(
        client.listTools(),
        HANDSHAKE_TIMEOUT_MS,
      );
      const info = client.getServerVersion();
      return {
        server: info ? { name: info.name, version: info.version } : null,
        tools: listed.tools.map((t) => ({
          name: t.name,
          description: t.description ?? '',
        })),
      };
    } catch (error) {
      throw translate(error);
    } finally {
      await client.close().catch(() => undefined);
    }
  }
}

/**
 * The transports report an HTTP refusal as `McpProbeHttpError` already. What
 * else can carry a status is read here: an error with the status in `code`,
 * an `UnauthorizedError`, or a status folded into the message. All become
 * one error the service can reason about by status.
 */
function translate(error: unknown): Error {
  if (error instanceof McpProbeHttpError) return error;
  const name = error instanceof Error ? error.name : '';
  const message = error instanceof Error ? error.message : String(error);
  if (name === 'UnauthorizedError') {
    return new McpProbeHttpError(401, 'Unauthorized');
  }
  const code = (error as { code?: unknown } | null)?.code;
  if (typeof code === 'number' && code >= 100 && code < 600) {
    return new McpProbeHttpError(code, message);
  }
  const inline = /HTTP (\d{3})/.exec(message);
  if (inline) return new McpProbeHttpError(Number(inline[1]), message);
  return error instanceof Error ? error : new Error(message);
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new Error(`MCP handshake timed out after ${ms} ms`)),
      ms,
    );
  });
  return Promise.race([promise, timeout]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}
