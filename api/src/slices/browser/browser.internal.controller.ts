import {
  Body,
  Controller,
  Param,
  Post,
  Req,
  UseGuards,
  applyDecorators,
} from '@nestjs/common';
import { ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { IBrowserGateway } from './domain';
import {
  BrowserSessionConnectionDto,
  BrowserSessionDto,
  CleanupSessionsDto,
  SetStatusDto,
} from './dtos';
import { BridleApiKeyGuard } from '../bridle/guards/bridleApiKey.guard';
import {
  ACTING_TOKEN_HEADER,
  AgentServiceCheck,
} from '../bridle/guards/agentService.check';
import { AgentServiceGuard } from '../bridle/guards/agentService.guard';
import { Public } from '#/user/auth/guards';
import { OpenSessionDto } from './dtos/openSession.dto';
import { IsString, IsNotEmpty } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

class OpenInternalSessionDto extends OpenSessionDto {
  @ApiProperty({
    description:
      'Whose session: the id of the chat sender, as the runtime has it. With the agent’s own token an account id, or `admin` for the Owner, must be the person the acting token proves; a name that is no account (a messenger sender, a share visitor) is taken as it came. With the hub key alone it is taken on the runtime’s word.',
  })
  @IsString()
  @IsNotEmpty()
  userId: string;
}

class InternalSessionRefDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  userId: string;
}

class InternalSetStatusDto extends SetStatusDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  userId: string;
}

const RUNTIME_HEADER_DECORATORS = [
  ApiHeader({ name: 'x-bridle-api-key', required: true }),
  ApiHeader({
    name: 'Authorization',
    required: false,
    description:
      'Bearer and the agent’s own token (RANCH_API_TOKEN of its pod). When present, the session of an account is opened only for the person the acting token proves.',
  }),
  ApiHeader({
    name: ACTING_TOKEN_HEADER,
    required: false,
    description:
      'The acting token the hub gave the runtime with the person’s message, unchanged. Required beside the agent’s own token when the call names an account.',
  }),
];

/** The three headers of a runtime route, for the API description. */
const RuntimeHeaders = () => applyDecorators(...RUNTIME_HEADER_DECORATORS);

/**
 * Service-to-service endpoints — called by the agent runtime, not by users.
 *
 * Who is calling, and for whom (RANCH-79, A8). Every route but `cleanup` is
 * behind the agent service guard: the hub key, and beside it the agent's own
 * token. A browser session belongs to a person, and the answer to an open
 * carries the address that drives their signed-in browser, so with the
 * agent's token the person is the one its acting token proves
 * (`x-ranch-acting-token`), in either form their id is stored under; a body
 * that names anybody else is refused. A turn nobody signed in for (a
 * messenger sender, a share visitor) has no acting token: it keeps its
 * session under the name it came with, and an account's id, or the Owner's,
 * is refused there (RANCH-91).
 *
 * A runtime from before the change sends the key alone and `ctx.from` as
 * `userId`. It is still believed, as before, and named in the start report:
 * with the key alone anyone holding the key can claim any userId. That door
 * closes with step B (`AgentServiceCheck`).
 *
 * `cleanup` is called by the cluster's cron job, which is no agent. It names
 * no agent and no person, and is the one route the key alone guards.
 */
@ApiTags('browser')
// Machine surface: called by an agent's runtime or the cleanup job, never
// with a person's token. @Public() only lifts the global JWT requirement;
// the guard on each route below still authenticates it.
@Public()
@Controller('browser/internal/sessions')
export class BrowserInternalController {
  constructor(
    private readonly gateway: IBrowserGateway,
    private readonly agentService: AgentServiceCheck,
  ) {}

  /** The person this call is made for, as the id their sessions are under. */
  private person(req: Request, claimed: string): Promise<string> {
    return this.agentService.personOfRequest(req, { claimed });
  }

  @Post()
  @UseGuards(AgentServiceGuard)
  @RuntimeHeaders()
  @ApiOperation({
    summary:
      'Open or reuse a session on behalf of a user. Used by the runtime before each browser_play call. With the agent’s own token: 403 PERSON_NOT_PROVEN when the user named is an account, or the Owner, and no acting token proves them.',
    operationId: 'openBrowserSessionInternal',
  })
  async open(
    @Body() dto: OpenInternalSessionDto,
    @Req() req: Request,
  ): Promise<BrowserSessionConnectionDto> {
    return (await this.gateway.openSession(
      await this.person(req, dto.userId),
      dto.accountKey,
      dto.loginUrl,
    )) as BrowserSessionConnectionDto;
  }

  @Post(':id/status')
  @UseGuards(AgentServiceGuard)
  @RuntimeHeaders()
  @ApiOperation({
    summary:
      'Report session status back from the runtime — typically idle after success or needs_login when Instagram redirected to /login.',
    operationId: 'setBrowserSessionStatusInternal',
  })
  async setStatus(
    @Param('id') id: string,
    @Body() dto: InternalSetStatusDto,
    @Req() req: Request,
  ): Promise<BrowserSessionDto> {
    return (await this.gateway.setStatus(
      await this.person(req, dto.userId),
      id,
      dto.status,
    )) as BrowserSessionDto;
  }

  @Post(':id/reset')
  @UseGuards(AgentServiceGuard)
  @RuntimeHeaders()
  @ApiOperation({
    summary:
      'Hard-reset a stuck session and return a fresh CDP URL on the same profile.',
    operationId: 'resetBrowserSessionInternal',
  })
  async reset(
    @Param('id') id: string,
    @Body() dto: InternalSessionRefDto,
    @Req() req: Request,
  ): Promise<BrowserSessionConnectionDto> {
    return (await this.gateway.resetSession(
      await this.person(req, dto.userId),
      id,
    )) as BrowserSessionConnectionDto;
  }

  @Post(':id/harvest')
  @UseGuards(AgentServiceGuard)
  @RuntimeHeaders()
  @ApiOperation({
    summary:
      'Pull cookies off the live Chrome attached to this session in Playwright storageState shape. The runtime calls this from browser_login_done after the user signs in via the VNC URL, then writes the result to .agent/browser-state/.',
    operationId: 'harvestBrowserSessionInternal',
  })
  async harvest(
    @Param('id') id: string,
    @Body() dto: InternalSessionRefDto,
    @Req() req: Request,
  ): Promise<{
    cookies: unknown[];
    origins: unknown[];
  }> {
    return this.gateway.harvestStorageState(
      await this.person(req, dto.userId),
      id,
    );
  }

  @Post('cleanup')
  @UseGuards(BridleApiKeyGuard)
  @ApiHeader({ name: 'x-bridle-api-key', required: true })
  @ApiOperation({
    summary:
      'Mark sessions idle for longer than `idleMinutes` (default 30) as expired. Called by the browser-pool-cleanup CronJob.',
    operationId: 'cleanupBrowserSessionsInternal',
  })
  async cleanup(
    @Body() body: CleanupSessionsDto = {},
  ): Promise<{ expired: number }> {
    const expired = await this.gateway.expireIdleSessions(
      body.idleMinutes ?? 30,
    );
    return { expired };
  }
}
