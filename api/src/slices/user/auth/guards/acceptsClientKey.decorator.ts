import { SetMetadata } from '@nestjs/common';

export const CLIENT_KEY_METADATA_KEY = 'auth:acceptsClientKey';

/**
 * Marks a route that a person's client key opens (RANCH-121).
 *
 * A client key (`rmc_…`, `user/mcpConnection`) is what a person pastes into
 * their own MCP client. It opens the tool server and nothing else: without
 * this mark `JwtAuthGuard` answers a client key with `TOKEN_INVALID`, on
 * every route. On a marked route the key is read as the person it belongs
 * to, with the role the account has at that request.
 *
 * The only routes that carry it are the MCP endpoints (`McpModule.forRoot`
 * in app.module.ts); `clientKey.spec.ts` pins that list. A REST route that
 * carried it would make a pasted key a second console session.
 *
 * `AcceptsClientKey(false)` on a handler takes it back from a class that
 * carries it: the session diagnostics sit in the MCP controller and list
 * every live session id, which is a console operator's to read.
 */
export const AcceptsClientKey = (accepts = true) =>
  SetMetadata(CLIENT_KEY_METADATA_KEY, accepts);
