import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import type { Request } from 'express';
import {
  AgentServiceCheck,
  HUB_KEY_HEADER,
  bearerOf,
  headerOf,
  setAgentServiceCaller,
} from './agentService.check';

/**
 * The guard of every route an agent's runtime calls (RANCH-79, A8): usage
 * reports, the runtime's browser sessions, its integration lookups and its
 * sign-ins to tool servers. The rule itself is `AgentServiceCheck`, which
 * the `/ws/agent` handshake calls too; this is its REST door.
 *
 * It reads the hub key (`x-bridle-api-key`), the agent's own token
 * (`Authorization: Bearer`), and every place a route names an agent in: the
 * `agentId` of the path, of the body and of the query. A route behind this
 * guard that names its agent anywhere else is not covered: name it
 * `agentId`.
 *
 * What it leaves behind:
 *  - `agentServiceCallerOf(req)`: the agent and what says so;
 *  - with the agent's own token, `req.user`, as `JwtAuthGuard` would have
 *    set it, so `callerAgentId(req)` answers here as it does in a tool.
 *    With the key alone there is no `req.user`: nothing proved an agent.
 *
 * These routes are `@Public()`: the global JWT guard steps aside for them,
 * because a runtime from before the change sends no token at all. So this
 * guard checks the token itself, and admits no other kind.
 */
@Injectable()
export class AgentServiceGuard implements CanActivate {
  constructor(private readonly check: AgentServiceCheck) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<Request>();
    const body = req.body as { agentId?: unknown } | undefined;
    const caller = this.check.admit({
      key: headerOf(req, HUB_KEY_HEADER),
      token: bearerOf(req.headers?.authorization),
      named: [
        req.params?.agentId,
        typeof body === 'object' && body !== null ? body.agentId : undefined,
        req.query?.agentId,
      ],
      surface: surfaceOf(req),
    });
    await this.check.confirm(caller);
    if (caller.bearer) {
      (req as Request & { user?: unknown }).user = caller.bearer;
    }
    setAgentServiceCaller(req, caller);
    return true;
  }
}

/** The route as it was declared, never the address that was asked for. */
function surfaceOf(req: Request): string {
  const route = (req as { route?: { path?: unknown } }).route;
  const path = typeof route?.path === 'string' ? route.path : 'a service route';
  return `${req.method ?? ''} ${path}`.trim();
}
