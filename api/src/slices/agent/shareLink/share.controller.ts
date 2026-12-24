import { Body, Controller, HttpCode, Post, UseGuards } from '@nestjs/common';
import { Public } from '#/user/auth/guards';
import {
  ApiBadRequestResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import {
  SHARE_LEGACY_DOOR_DAYS,
  SHARE_LEGACY_RECENT_DAYS,
  ShareLinkService,
} from './domain';
import {
  ShareResolveRequestDto,
  ShareResolvedDto,
  ShareVisitorDto,
  ShareVisitorRequestDto,
} from './dtos';
import { ShareRateLimitGuard } from './guards/shareRateLimit.guard';

/**
 * Visitor side of agent sharing (CLEAN-66). Unguarded on purpose: whoever
 * holds the link is the credential, and a share visitor has no account. The
 * token is the only thing that grants anything, so it travels in the body
 * (never a query string, which lands in access logs and Referer headers).
 */
@ApiTags('share')
@Controller('share')
// Public routes: what bounds them is the caller's address (RANCH-93).
@UseGuards(ShareRateLimitGuard)
export class ShareController {
  constructor(private readonly shareLinks: ShareLinkService) {}

  // Share-link visitors hold a link, not an account: the token in the body is
  // the credential and an unknown or revoked one is a 404.
  @Public()
  @Post('resolve')
  @HttpCode(200)
  @ApiOperation({
    operationId: 'resolveShareLink',
    summary:
      'Exchange a share token for what the visitor may know about the agent ' +
      'behind it: id, name and status, its description, the skills of its ' +
      'template, its configured request limits (values only, never usage) ' +
      'and what may be attached. Nothing else about the agent is exposed. ' +
      'An unknown token and a revoked token answer with the exact ' +
      "same 404 body ({ code: 'SHARE_LINK_NOT_FOUND' }), so a link that was " +
      'turned off is indistinguishable from one that never existed. A ' +
      'malformed token is rejected as 400 before any lookup happens.',
  })
  @ApiOkResponse({ type: ShareResolvedDto })
  @ApiNotFoundResponse({
    description:
      'No usable link behind this token — unknown, revoked, or pointing at ' +
      'an agent that no longer exists. One identical body (`{ code: ' +
      "'SHARE_LINK_NOT_FOUND' }`) for all three, so a visitor cannot tell " +
      'a link that was turned off from one that never existed (FR-013).',
  })
  @ApiBadRequestResponse({
    description:
      'The token is missing or does not look like a share token; rejected by ' +
      'validation before any lookup happens.',
  })
  async resolve(
    @Body() dto: ShareResolveRequestDto,
  ): Promise<ShareResolvedDto> {
    const resolved = await this.shareLinks.resolveForVisitor(dto.token);
    return {
      agentId: resolved.agentId,
      agentName: resolved.agentName,
      agentStatus: resolved.agentStatus,
      description: resolved.description,
      skills: resolved.skills.map((skill) => ({
        title: skill.title,
        description: skill.description,
      })),
      exampleQuestions: [...resolved.exampleQuestions],
      limits: resolved.limits && {
        perMinute: resolved.limits.perMinute,
        perHour: resolved.limits.perHour,
        perDay: resolved.limits.perDay,
      },
      attachments: {
        maxPerMessage: resolved.attachments.maxPerMessage,
        maxFileBytes: resolved.attachments.maxFileBytes,
        maxMessageBytes: resolved.attachments.maxMessageBytes,
        kinds: [...resolved.attachments.kinds],
      },
    };
  }

  // The visitor's own door (RANCH-79). Public like `resolve`, and a POST
  // for the same reason: nothing a visitor holds goes into a URL.
  @Public()
  @Post('visitor')
  @HttpCode(200)
  @ApiOperation({
    operationId: 'enterShareConversation',
    summary:
      'Tell which conversation a share visitor has with the agent behind a ' +
      'link. The visitor is whoever holds the link and a proof: a random ' +
      'value their browser made and keeps, of which only a hash is stored. ' +
      'A proof seen for the first time starts a new conversation under a ' +
      'name the server makes up; the name is shown in the console and ' +
      'opens nothing by itself. A browser that kept an id from before ' +
      'visitors had a proof sends it as `legacyId`: when it names a ' +
      'conversation of the agent, the conversation is given to the proof ' +
      'and the id opens nothing afterwards. That exchange is made once ' +
      `per conversation, for ${SHARE_LEGACY_DOOR_DAYS} days after the release that introduced ` +
      'the proof, and only for a conversation that began before that ' +
      'release, is still open and had a message in the last ' +
      `${SHARE_LEGACY_RECENT_DAYS} days. Each exchange, and each later presentation of an ` +
      'exchanged id, is written to the log with the ids of the link and of ' +
      'the visitor row. Called by the share page before it opens the chat; the ' +
      'chat routes and the socket then take the proof as `X-Share-Visitor` ' +
      'and `shareVisitor`.',
  })
  @ApiOkResponse({ type: ShareVisitorDto })
  @ApiNotFoundResponse({
    description:
      'No usable link behind this token. The same body as `resolve` ' +
      "answers (`{ code: 'SHARE_LINK_NOT_FOUND' }`).",
  })
  @ApiForbiddenResponse({
    description:
      'The old id can no longer be exchanged. `{ code: ' +
      "'SHARE_VISITOR_REPLACED', message }`: it was exchanged already, and " +
      'the conversation opens to the browser that did it. `{ code: ' +
      `'SHARE_VISITOR_EXPIRED', message }\`: the ${SHARE_LEGACY_DOOR_DAYS} days have passed, or the ` +
      `conversation had no message for ${SHARE_LEGACY_RECENT_DAYS} days; the answer does not say which. In ` +
      'both cases the same call without `legacyId` starts a new ' +
      'conversation. Never 401: a share visitor has no account to sign in ' +
      'to.',
  })
  @ApiBadRequestResponse({
    description:
      'The token, the proof or the old id does not have its shape; ' +
      'rejected by validation before any lookup happens.',
  })
  async enter(@Body() dto: ShareVisitorRequestDto): Promise<ShareVisitorDto> {
    const entry = await this.shareLinks.enterAsVisitor(
      dto.token,
      dto.proof,
      dto.legacyId,
    );
    // Named, like `resolve`: nothing reaches a visitor by being on a record.
    return { conversation: entry.channel };
  }
}
