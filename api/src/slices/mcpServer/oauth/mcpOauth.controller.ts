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
  Res,
  UseGuards,
} from '@nestjs/common';
import {
  ApiHeader,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import type { Response } from 'express';
import { Public } from '#/user/auth/guards';
import { BridleApiKeyGuard } from '#/bridle/guards/bridleApiKey.guard';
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

/**
 * In-chat OAuth "Connect" flow for OAuth-based MCP servers (CLEAN-75). `start`
 * and `status` are called by the agent runtime (x-bridle-api-key, the same auth
 * it uses for every other ranch call); `callback` is hit by the user's browser
 * after they log in at the provider — it carries no key, only the opaque
 * `state` we minted, so it is @Public.
 */
@ApiTags('mcp-oauth')
@Controller('mcp-servers/:serverId/oauth')
export class McpOauthController {
  private readonly logger = new Logger(McpOauthController.name);

  constructor(private readonly service: McpOauthService) {}

  // Called with the bridle key (x-bridle-api-key), never a user JWT, so the
  // global guard must step aside; BridleApiKeyGuard still authenticates.
  @Public()
  @Post('start')
  @UseGuards(BridleApiKeyGuard)
  @ApiHeader({ name: 'x-bridle-api-key', required: true })
  @ApiOperation({
    operationId: 'startMcpOauth',
    summary:
      'Begin an OAuth connect for an agent. Returns the authorization URL the agent sends the user in chat. On the Ranch assistant only the Owner connects anything: a subject that is not the Owner, and the agent-wide connection, answer 403.',
  })
  @ApiOkResponse({ type: StartMcpOauthResultDto })
  async start(
    @Param('serverId') serverId: string,
    @Body() dto: StartMcpOauthDto,
  ): Promise<StartMcpOauthResultDto> {
    // The runtime cannot say who asked (one bridle key for all): on the
    // Ranch assistant only the Owner's own identity is let through
    // (RANCH-8, C11).
    const refusal = await this.service.runtimeRefusal(dto.agentId, dto.subject);
    if (refusal) throw new ForbiddenException(refusal);
    return this.service.start({
      startedVia: 'runtime',
      serverId,
      agentId: dto.agentId,
      ...(dto.subject ? { subject: dto.subject } : {}),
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

  // Same credential as start.
  @Public()
  @Get('status')
  @UseGuards(BridleApiKeyGuard)
  @ApiHeader({ name: 'x-bridle-api-key', required: true })
  @ApiOperation({
    operationId: 'mcpOauthStatus',
    summary:
      'Whether the given agent already has a usable token for this server.',
  })
  @ApiOkResponse({ type: McpOauthStatusDto })
  async status(
    @Param('serverId') serverId: string,
    @Query('agentId') agentId: string,
    @Query('subject') subject?: string,
  ): Promise<McpOauthStatusDto> {
    return this.service.status(serverId, agentId, subject || undefined);
  }
}
