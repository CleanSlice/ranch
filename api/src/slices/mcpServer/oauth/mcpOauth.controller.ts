import { randomBytes } from 'crypto';
import {
  ForbiddenException,
  Body,
  Controller,
  Get,
  Logger,
  Param,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
  applyDecorators,
} from '@nestjs/common';
import {
  ApiHeader,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { Public } from '#/user/auth/guards';
import {
  ACTING_TOKEN_HEADER,
  AgentServiceCheck,
} from '#/bridle/guards/agentService.check';
import { AgentServiceGuard } from '#/bridle/guards/agentService.guard';
import { callbackPageCsp, renderCallbackPage } from './callbackPage';
import { McpOauthService } from './domain/mcpOauth.service';
import {
  McpOauthCallbackRefused,
  isSaidOnCallbackPage,
} from './domain/mcpOauthCallbackRefusal';
import {
  McpOauthStatusDto,
  StartMcpOauthDto,
  StartMcpOauthResultDto,
} from './dtos/startMcpOauth.dto';

/** The three headers of a runtime route, for the API description. */
const RuntimeHeaders = () =>
  applyDecorators(
    ApiHeader({ name: 'x-bridle-api-key', required: true }),
    ApiHeader({
      name: 'Authorization',
      required: false,
      description:
        'Bearer and the agent’s own token (RANCH_API_TOKEN of its pod). When present, agentId must be that agent.',
    }),
    ApiHeader({
      name: ACTING_TOKEN_HEADER,
      required: false,
      description:
        'The acting token the hub gave the runtime with the person’s message, unchanged. Required beside the agent’s own token when subject is a person’s id.',
    }),
  );

/**
 * In-chat OAuth "Connect" flow for OAuth-based MCP servers (CLEAN-75). `start`
 * and `status` are called by the agent runtime (x-bridle-api-key, the same auth
 * it uses for every other ranch call); `callback` is hit by the user's browser
 * after they log in at the provider — it carries no key, only the opaque
 * `state` we minted, so it is @Public.
 *
 * Who the runtime is, and for whom it asks (RANCH-79, A8). Beside the key a
 * runtime sends its agent's own token: then `agentId` is the token's agent,
 * and a `subject` that is a person (an account id, or `admin`) is the one
 * the acting token proves. A subject that is no account (a messenger sender,
 * a share link's client id) has nobody to prove and passes as before. A
 * runtime from before the change sends the key alone and is still believed,
 * and named in the start report, until step B (`AgentServiceCheck`).
 */
@ApiTags('mcp-oauth')
@Controller('mcp-servers/:serverId/oauth')
export class McpOauthController {
  private readonly logger = new Logger(McpOauthController.name);

  constructor(
    private readonly service: McpOauthService,
    private readonly agentService: AgentServiceCheck,
  ) {}

  /**
   * The subject as the runtime may use it: a person's id only when the
   * acting token proves that person, anything else as it came.
   */
  private async subjectOf(
    req: Request,
    subject: string | undefined,
  ): Promise<string | undefined> {
    if (!subject) return undefined;
    return this.agentService.personOfRequest(req, {
      claimed: subject,
      required: false,
    });
  }

  // Called by an agent's runtime, never with a person's token, so the global
  // guard must step aside; AgentServiceGuard still authenticates.
  @Public()
  @Post('start')
  @UseGuards(AgentServiceGuard)
  @RuntimeHeaders()
  @ApiOperation({
    operationId: 'startMcpOauth',
    summary:
      'Begin an OAuth connect for an agent. Returns the authorization URL the agent sends the user in chat. On the Ranch assistant only the Owner connects anything: a subject that is not the Owner, and the agent-wide connection, answer 403. With the agent’s own token: 403 AGENT_NOT_YOURS for another agent, 403 PERSON_NOT_PROVEN for a person the acting token does not prove.',
  })
  @ApiOkResponse({ type: StartMcpOauthResultDto })
  async start(
    @Param('serverId') serverId: string,
    @Body() dto: StartMcpOauthDto,
    @Req() req: Request,
  ): Promise<StartMcpOauthResultDto> {
    const subject = await this.subjectOf(req, dto.subject);
    // A runtime on the hub key alone cannot say who asked (one key for
    // all): on the Ranch assistant only the Owner's own identity is let
    // through (RANCH-8, C11). Asked after the person is proven, so that
    // with the agent's token it is asked about nobody else.
    const refusal = await this.service.runtimeRefusal(dto.agentId, subject);
    if (refusal) throw new ForbiddenException(refusal);
    return this.service.start({
      startedVia: 'runtime',
      serverId,
      agentId: dto.agentId,
      ...(subject ? { subject } : {}),
      ...(dto.email ? { email: dto.email } : {}),
      ...(dto.returnTo ? { returnTo: dto.returnTo } : {}),
    });
  }

  @Get('callback')
  @Public()
  @ApiOperation({
    operationId: 'mcpOauthCallback',
    summary:
      'OAuth redirect target. Exchanges the code, stores the per-agent token, wakes the agent, and shows a return-to-chat page.',
  })
  async callback(
    @Param('serverId') serverId: string,
    @Query('code') code: string,
    @Query('state') state: string,
    @Res() res: Response,
  ): Promise<void> {
    let heading = 'Connected ✅';
    let sub = 'You can return to the chat.';
    let returnTo: string | null = null;
    try {
      if (!code || !state) {
        throw new McpOauthCallbackRefused('Missing code or state');
      }
      const { serverName, redirectBack } = await this.service.handleCallback(
        serverId,
        state,
        code,
      );
      heading = `Connected to ${serverName} ✅`;
      // Only a successful login goes back on its own: after a failure the
      // person should read why before the page moves on.
      returnTo = redirectBack;
      if (returnTo) sub = 'Your account is linked.';
    } catch (err) {
      heading = 'Connection failed';
      // Only the rejections the service worded for the person signing in
      // reach this page ("handshake expired — start again"), and they are
      // told apart by their class, not by being an HTTP error: a provider's
      // answer, an address the outside-address rule refused, a setting that
      // is not configured all arrive as HTTP errors too, and none of them
      // is for whoever holds a link to a public page (RANCH-79, A35). Those
      // are logged here and shown as one fixed sentence.
      sub = isSaidOnCallbackPage(err)
        ? err.message
        : 'Please try connecting again from the chat.';
      this.logger.warn(
        `OAuth callback failed (serverId=${serverId}): ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
      res.status(400);
    }
    // The server name and the error text are provider-chosen; the page
    // escapes both, and the CSP admits only its own nonce-tagged script so
    // nothing that slipped through could run anyway.
    const nonce = randomBytes(16).toString('base64');
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Content-Security-Policy', callbackPageCsp(nonce));
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.send(renderCallbackPage({ heading, sub, nonce, returnTo }));
  }

  // Same credentials as start.
  @Public()
  @Get('status')
  @UseGuards(AgentServiceGuard)
  @RuntimeHeaders()
  @ApiOperation({
    operationId: 'mcpOauthStatus',
    summary:
      'Whether the given agent already has a usable token for this server.',
  })
  @ApiOkResponse({ type: McpOauthStatusDto })
  async status(
    @Param('serverId') serverId: string,
    @Query('agentId') agentId: string,
    @Query('subject') subject: string | undefined,
    @Req() req: Request,
  ): Promise<McpOauthStatusDto> {
    return this.service.status(
      serverId,
      agentId,
      await this.subjectOf(req, subject || undefined),
    );
  }
}
