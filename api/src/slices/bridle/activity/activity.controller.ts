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
import { clientIdFromJwtPayload } from '../domain/chatIdentity';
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
  ) {}

  @ApiOperation({
    description:
      'What each agent is doing in the caller own conversation with it ' +
      '(CLEAN-285): working (waiting, analysing, writing), a reply the ' +
      'caller has not seen, or a turn that was not finished. Nothing of ' +
      'another person conversation is in the answer, whatever the role, ' +
      'and no text of a message or a step. The console reads this when it ' +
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
    if (!identity) return { agents: [], at };
    const reach = await this.access.reachableIds(accessCallerOf(req));
    const agents = await this.activity.snapshot(identity.clientId, (agentId) =>
      reach.has(agentId),
    );
    return {
      agents: agents.map((a) => ({
        agentId: a.agentId,
        kind: a.kind,
        since: new Date(a.since).toISOString(),
      })),
      at,
    };
  }
}
