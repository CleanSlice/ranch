import { clientIdFromJwtPayload } from '#/bridle/domain/chatIdentity';
import {
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  HttpCode,
  Logger,
  NotFoundException,
  Param,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { Request, Response } from 'express';
import { JwtAuthGuard, Roles } from '#/user/auth/guards';
import { IAuthTokenPayload } from '#/user/auth/domain/auth.types';
import { UserRoleTypes } from '#/user/user/domain';
import { AgentAccessService } from '#/user/agentAccess/domain/agentAccess.service';
import { AgentScoped, accessCallerOf } from '#/user/agentAccess/guards';
import {
  TranscriptMessage,
  TranscriptReaderService,
} from '#/agent/file/domain';
import {
  IChatGateway,
  IChatTopicGateway,
  ChatSourceService,
  IChatSessionData,
  ChatSyncService,
  formatChatExport,
  topicLabelsFor,
  topicLanguageOf,
} from './domain';
import {
  ChatFeedbackDto,
  ChatSeenDto,
  ChatListResponseDto,
  ChatMessagesQueryDto,
  ChatMessagesResponseDto,
  ChatSessionDto,
  toChatSessionDto,
  CreateChatFeedbackDto,
  ExportChatQueryDto,
  MyChatsQueryDto,
  SyncChatsDto,
  SyncChatsResponseDto,
} from './dtos';

type AuthedRequest = Request & { user?: IAuthTokenPayload };

const OWN_CHANNEL = 'bridle';
const APP_FEEDBACK_SOURCE = 'app';

// End users never see tool-call debug events — hard-capped, no `types` override,
// and export is capped the same way (no tool events leak, even in json).
const USER_TYPES: TranscriptMessage['role'][] = [
  'user',
  'assistant',
  'summary',
];

/**
 * End-user-facing "my chat history" (Phase 6). Unlike the admin ChatController
 * (Owner/Admin, sees every chat), this is JWT-only (any authenticated user) and
 * scoped server-side to the caller's OWN bridle sessions — a user can never
 * read another user's chat, and every id in the path is ownership-checked.
 */
@ApiTags('chats')
@ApiBearerAuth()
@Controller('me/chats')
@UseGuards(JwtAuthGuard)
// Stated, not left to a default: a route with no @Roles asks for Admin
// (CLEAN-232), and these are every signed-in account's own conversations.
@Roles(UserRoleTypes.User)
export class MyChatController {
  private readonly logger = new Logger(MyChatController.name);

  constructor(
    private readonly chats: IChatGateway,
    private readonly reader: TranscriptReaderService,
    private readonly sync: ChatSyncService,
    private readonly sources: ChatSourceService,
    private readonly access: AgentAccessService,
    private readonly topics: IChatTopicGateway,
  ) {}

  /**
   * The conversations with the topics of each one's summary, by label
   * (CLEAN-270). The app console has more than one language, so the label
   * is in the one the request asks for (`Accept-Language`), English when
   * the console does not have it. One read of the topics for the page.
   *
   * What comes out is the DTO, field by field (`toChatSessionDto`), never
   * the row with its topics added: the row has columns no DTO declares.
   */
  private async withTopics(
    sessions: IChatSessionData[],
    req: AuthedRequest,
  ): Promise<ChatSessionDto[]> {
    const header = req.headers?.['accept-language'];
    const labelsOf = await topicLabelsFor(
      this.topics,
      sessions,
      topicLanguageOf(typeof header === 'string' ? header : undefined),
    );
    return sessions.map((session) =>
      toChatSessionDto(session, { topics: labelsOf(session) }),
    );
  }

  @ApiOperation({
    description:
      "List the current user's own chat sessions, newest first. `agentId` " +
      'keeps the ones with that agent; `search` keeps those whose title or ' +
      'last message contains the text.',
    operationId: 'getMyChats',
  })
  @ApiOkResponse({ type: ChatListResponseDto })
  @Get()
  @AgentScoped('query.agentId')
  async list(
    @Query() q: MyChatsQueryDto,
    @Req() req: AuthedRequest,
  ): Promise<ChatListResponseDto> {
    const page = q.page ?? 1;
    const perPage = q.perPage ?? 50;
    // Their own conversations with the agents they still reach (CLEAN-231):
    // history with an agent taken away is hidden, not deleted, and returns
    // with the access.
    const reach = await this.access.reachableIds(accessCallerOf(req));
    const { items, total } = await this.chats.list({
      // One agent's conversations, or a search (CLEAN-248). The guard has
      // already answered 404 for an agent the caller does not reach, so the
      // id may stand in for the scope below it.
      ...(q.agentId ? { agentId: q.agentId } : {}),
      ...(q.search ? { search: q.search } : {}),
      agentScope: reach.where(),
      channel: OWN_CHANNEL,
      externalUserId: this.ownExternalId(req),
      archived: q.archived ?? false,
      page,
      perPage,
    });
    return {
      items: await this.withTopics(items, req),
      total,
      page,
      perPage,
    };
  }

  @ApiOperation({
    description: "Get one of the current user's own chat sessions.",
    operationId: 'getMyChat',
  })
  @ApiOkResponse({ type: ChatSessionDto })
  @Get(':id')
  async detail(
    @Param('id') id: string,
    @Req() req: AuthedRequest,
  ): Promise<ChatSessionDto> {
    const [session] = await this.withTopics(
      [await this.requireOwned(id, this.ownExternalId(req), req)],
      req,
    );
    return session;
  }

  @ApiOperation({
    description:
      "Replay one of the current user's own chats, tail-first. `summary` " +
      'markers are shown inline; tool events are never exposed to end users.',
    operationId: 'getMyChatMessages',
  })
  @ApiOkResponse({ type: ChatMessagesResponseDto })
  @Get(':id/messages')
  async messages(
    @Param('id') id: string,
    @Query() q: ChatMessagesQueryDto,
    @Req() req: AuthedRequest,
  ): Promise<ChatMessagesResponseDto> {
    const session = await this.requireOwned(id, this.ownExternalId(req), req);

    const path = `data/sessions/${session.sessionKey}.jsonl`;
    let all: TranscriptMessage[];
    try {
      all = await this.reader.read(session.agentId, path, {
        types: USER_TYPES,
        filterTransient: true,
      });
    } catch (err) {
      this.logger.warn(
        `transcript read failed for ${session.agentId}/${session.sessionKey}: ${(err as Error).message}`,
      );
      return { messages: [], nextCursor: null, hasMore: false };
    }

    // End users never get the model-facing text, only what they typed.
    const page = TranscriptReaderService.page(all, q.cursor, q.limit ?? 50);
    // Both come from the token (ownExternalId, isAdmin), not from anything
    // the caller typed; the first is the same test requireOwned applies.
    const viewer = this.ownExternalId(req);
    return {
      ...page,
      messages: await this.sources.attach(
        TranscriptReaderService.withoutAgentText(page.messages),
        { clientId: viewer, isAdmin: this.isAdmin(req) },
      ),
    };
  }

  @ApiOperation({
    description:
      "Reconcile the current user's OWN chats from S3 into the index " +
      '(self-service, non-admin). Only sessions belonging to the caller are ' +
      'touched, in the agents the caller already has a conversation with; ' +
      'the counts in the answer are about those alone, and an `agentId` ' +
      'the caller has no conversation with scans nothing (CLEAN-232). A ' +
      'manual fallback when realtime indexing has not caught up.',
    operationId: 'syncMyChats',
  })
  @ApiOkResponse({ type: SyncChatsResponseDto })
  @Post('sync')
  @AgentScoped('body.agentId')
  async syncMine(
    @Body() dto: SyncChatsDto,
    @Req() req: AuthedRequest,
  ): Promise<SyncChatsResponseDto> {
    return this.sync.syncForExternalUser(
      this.ownExternalId(req),
      dto.agentId,
      await this.access.reachableIds(accessCallerOf(req)),
    );
  }

  @ApiOperation({
    description:
      'The caller has their current conversation with this agent on screen ' +
      '(CLEAN-285). Moves the "last seen" mark of that conversation to now, ' +
      'which is what the agent list measures "a reply you have not seen" ' +
      'against. Only the conversation of the caller is touched; with none ' +
      'yet, nothing is written.',
    operationId: 'markMyChatSeen',
  })
  @ApiNoContentResponse()
  @HttpCode(204)
  @Post('seen')
  @AgentScoped('body.agentId')
  async seen(@Body() dto: ChatSeenDto, @Req() req: AuthedRequest): Promise<void> {
    await this.chats.markSeen(dto.agentId, this.ownExternalId(req), new Date());
  }

  @ApiOperation({
    description: "Set the current user's 👍/👎 on a message in their own chat.",
    operationId: 'createMyChatFeedback',
  })
  @ApiOkResponse({ type: ChatFeedbackDto })
  @Post(':id/feedback')
  async createFeedback(
    @Param('id') id: string,
    @Body() dto: CreateChatFeedbackDto,
    @Req() req: AuthedRequest,
  ): Promise<ChatFeedbackDto> {
    await this.requireOwned(id, this.ownExternalId(req), req);
    return this.chats.upsertFeedback({
      sessionId: id,
      messageId: dto.messageId,
      rating: dto.rating,
      comment: dto.comment,
      source: APP_FEEDBACK_SOURCE,
      // authorId is the caller's real user id (`sub`), NOT the resolved channel
      // id: the Owner's channel is `admin`, and the author is still a person.
      authorId: this.requireSub(req),
    });
  }

  @ApiOperation({
    description: "Clear the current user's feedback on a message (toggle-off).",
    operationId: 'deleteMyChatFeedback',
  })
  @HttpCode(204)
  @Delete(':id/feedback/:messageId')
  async deleteFeedback(
    @Param('id') id: string,
    @Param('messageId') messageId: string,
    @Req() req: AuthedRequest,
  ): Promise<void> {
    await this.requireOwned(id, this.ownExternalId(req), req);
    await this.chats.deleteFeedback(id, messageId, this.requireSub(req));
  }

  @ApiOperation({
    description: "List the current user's own feedback for one of their chats.",
    operationId: 'listMyChatFeedback',
  })
  @ApiOkResponse({ type: [ChatFeedbackDto] })
  @Get(':id/feedback')
  async listFeedback(
    @Param('id') id: string,
    @Req() req: AuthedRequest,
  ): Promise<ChatFeedbackDto[]> {
    await this.requireOwned(id, this.ownExternalId(req), req);
    return this.chats.listFeedbackByAuthor(id, this.requireSub(req));
  }

  @ApiOperation({
    description:
      "Download the current user's own chat as json / markdown / csv.",
    operationId: 'exportMyChat',
  })
  // @Res() bypasses the global {success,data} interceptor so we return the raw
  // file with download headers (same pattern as the admin export).
  @Get(':id/export')
  async export(
    @Param('id') id: string,
    @Query() q: ExportChatQueryDto,
    @Req() req: AuthedRequest,
    @Res() res: Response,
  ): Promise<void> {
    const session = await this.requireOwned(id, this.ownExternalId(req), req);
    const format = q.format ?? 'json';
    const path = `data/sessions/${session.sessionKey}.jsonl`;
    let messages: TranscriptMessage[] = [];
    try {
      messages = await this.reader.read(session.agentId, path, {
        types: USER_TYPES, // no tool events for end users, even in json
        filterTransient: true,
      });
    } catch (err) {
      this.logger.warn(
        `export read failed for ${session.agentId}/${session.sessionKey}: ${(err as Error).message}`,
      );
    }

    const { body, contentType, ext } = formatChatExport(
      format,
      session,
      TranscriptReaderService.withoutAgentText(messages),
    );
    const safeKey = session.sessionKey.replace(/[^\w.-]/g, '_');
    res.setHeader('Content-Type', contentType);
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="chat-${safeKey}.${ext}"`,
    );
    res.end(body);
  }

  /**
   * The caller's OWN bridle identity — the exact value their chats are keyed
   * under (ChatSession.externalUserId / `bridle:<id>`). It is whatever the
   * bridle hub gives the same token, by the same function
   * (`clientIdFromJwtPayload`): `admin` for the Owner, the JWT `sub` for
   * everyone else, an Admin included since CLEAN-236. One function, so the
   * two cannot diverge; when they did, "my history" silently showed nothing.
   */
  private ownExternalId(req: AuthedRequest): string {
    const identity = clientIdFromJwtPayload(
      req.user as unknown as Record<string, unknown>,
    );
    return identity?.clientId ?? this.requireSub(req);
  }

  /** Whether the caller's token carries an administrator's role. */
  private isAdmin(req: AuthedRequest): boolean {
    const roles = req.user?.roles ?? [];
    return (
      roles.includes(UserRoleTypes.Owner) || roles.includes(UserRoleTypes.Admin)
    );
  }

  private requireSub(req: AuthedRequest): string {
    const sub = req.user?.sub;
    if (!sub) throw new ForbiddenException('No authenticated user');
    return sub;
  }

  /**
   * Fetch a session and prove the caller owns it. Returns 404 (not 403) on a
   * mismatch so we never confirm the existence of someone else's chat.
   */
  private async requireOwned(
    id: string,
    externalUserId: string,
    req: AuthedRequest,
  ): Promise<IChatSessionData> {
    const session = await this.chats.findById(id);
    const notFound = `Chat ${id} not found`;
    if (
      !session ||
      session.channel !== OWN_CHANNEL ||
      session.externalUserId !== externalUserId
    ) {
      throw new NotFoundException(notFound);
    }
    // Theirs, and with an agent they still reach (CLEAN-231). The same 404.
    await this.access.assertReaches(
      accessCallerOf(req),
      session.agentId,
      notFound,
    );
    return session;
  }
}
