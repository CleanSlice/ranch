import { stripSecretsDeep, writeOnly, type WriteOnly } from '#/setup/writeOnly';
import {
  MCP_SERVER_SECRET_FIELDS,
  type IMcpServerData,
} from './mcpServer.types';

/**
 * A tool server as it may leave the API, to anybody, the Owner included
 * (CLEAN-275): its credential is write-only (`authValueSet` says whether one
 * is stored), and so is the OAuth client id the API registered for itself,
 * which no reader needs. Every route answer and tool result that carries a
 * server goes through this; the runtime gets its own list whole from
 * `GET /agents/:id/mcps`, and the pod from `MCP_SERVERS_B64`.
 */
export function mcpServerAsRead<T extends IMcpServerData>(
  server: T,
): WriteOnly<T, (typeof MCP_SERVER_SECRET_FIELDS)[number]> {
  // Any other secret-named field a row grows is left out too.
  return stripSecretsDeep(writeOnly(server, MCP_SERVER_SECRET_FIELDS));
}
