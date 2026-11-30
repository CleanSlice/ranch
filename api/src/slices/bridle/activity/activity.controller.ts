import { Controller, Get, Req, UseGuards } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { Request } from 'express';
import { JwtAuthGuard, Roles } from '#/user/auth/guards';
import { IAuthTokenPayload } from '#/user/auth/domain/auth.types';
import { UserRoleTypes } from '#/user/user/domain';
import { AgentAccessService } from '#/user/agentAccess/domain/agentAccess.service';
import { accessCallerOf } from '#/user/agentAccess/guards';
import {
  clientIdFromJwtPayload,
  consoleSessionOf,
} from '../domain/chatIdentity';
import { ConsoleReachService } from '../domain/consoleReach.service';
import { seesLinks } from './exchangeView';
import { ActivityService } from './activity.service';
import { ActivitySnapshotDto } from './activity.dto';

type AuthedRequest = Request & { user?: IAuthTokenPayload };

@ApiTags('activity')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Roles(UserRoleTypes.User)
@Controller('me/activity')
export class ActivityController {
  constructor(
    private readonly activity: ActivityService,
    private readonly access: AgentAccessService,
    private readonly reach: ConsoleReachService,
  ) {}

  @ApiOperation({
    description:
      'What each agent is doing in the caller own conversation with it ' +
      '(CLEAN-285): working (waiting, analysing, writing), a reply the ' +
      'caller has not seen, or a turn that was not finished. Nothing of ' +
      'another person conversation is in the answer, whatever the role, ' +
      'and no text of a message or a step. With it, the open questions ' +
      'between agents the caller may see (RANCH-3): those asked in their ' +
      'own conversation and, for an Owner or Admin who manages both ' +
      'agents, the fact that the two are talking, with nothing of whose ' +
      'conversation it is. The console reads this when it ' +
      'connects to the feed and after every reconnect.',
    operationId: 'getMyActivity',
  })
  @ApiOkResponse({ type: ActivitySnapshotDto })
  @Get()
  async snapshot(@Req() req: AuthedRequest): Promise<ActivitySnapshotDto> {
    const identity = clientIdFromJwtPayload(
      req.user as unknown as Record<string, unknown>,
    );
    const at = new Date().toISOString();
    const payload = req.user as unknown as Record<string, unknown>;
    if (!identity) return { agents: [], exchanges: [], at };
    const reach = await this.access.reachableIds(accessCallerOf(req));
    const agents = await this.activity.snapshot(identity.clientId, (agentId) =>
      reach.has(agentId),
    );
    const session = consoleSessionOf(payload);
    const exchanges = await this.activity.exchangesFor({
      clientId: identity.clientId,
      seesLinks: seesLinks(session?.role),
      reaches: (agentId) => reach.has(agentId),
      manages: (agentId) => this.reach.manages(session, agentId),
    });
    return {
      exchanges,
      agents: agents.map((a) => ({
        agentId: a.agentId,
        kind: a.kind,
        since: new Date(a.since).toISOString(),
      })),
      at,
    };
  }
}
