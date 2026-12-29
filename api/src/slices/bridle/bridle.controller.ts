import {
  Controller,
  Post,
  Get,
  Delete,
  Body,
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpCode,
  HttpException,
  HttpStatus,
  Inject,
  NotFoundException,
  ServiceUnavailableException,
  UnauthorizedException,
  Param,
  ParseIntPipe,
  Put,
  Query,
  Req,
  Res,
  Logger,
  UploadedFile,
  UseGuards,
  UseInterceptors,
  applyDecorators,
  forwardRef,
  Optional,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import { SourceContentQueryDto } from '#/reins/source/dtos/sourceContent.query.dto';
import {
  ApiTags,
  ApiOperation,
  ApiBadRequestResponse,
  ApiBody,
  ApiConflictResponse,
  ApiConsumes,
  ApiForbiddenResponse,
  ApiGoneResponse,
  ApiHeader,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiProduces,
  ApiQuery,
  ApiServiceUnavailableResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { JwtService } from '@nestjs/jwt';
import { Public } from '#/user/auth/guards';
import { sendStoredContent } from '#/setup/browserContent';
import { FileProposalService } from '#/agent/file/domain/fileProposal.service';
import type { FileChangeProposalDto } from '#/agent/file/dtos';
import {
  BridleSyncService,
  IBridleGateway,
  BridleAttachmentService,
  SourceAccessService,
  BridleResetErrorCodes,
  BridleChannelErrorCodes,
  MAX_ATTACHMENT_BYTES,
  CHAT_AGENT_NOT_FOUND,
  ConsoleReachService,
  buildParts,
  clientIdFromJwtPayload,
  consoleSessionOf,
  OWNER_CLIENT_ID,
  hasShareToken,
  parseBearer,
  resolveShareIdentity,
} from './domain';
import { IActingAssistant, actingAssistantOf } from './domain/bridle.types';
import type {
  ChatHeaders,
  IAttachmentRequester,
  IBridleActing,
  IChatAuth,
  IConsoleSession,
} from './domain';
import { ActingPartyService } from '#/user/auth/domain/actingParty.service';
import {
  AuthErrorCodes,
  classifyJwtError,
  isCallToken,
  sessionEnded,
  unauthorized,
} from '#/user/auth/domain/auth.types';
import {
  SendMessageDto,
  BridleHealthDto,
  BridleAgentHealthDto,
  BridleConnectedAgentDto,
  BridleAttachmentDto,
  ArchiveTranscriptResponseDto,
  TranscriptQueryDto,
  TranscriptResponseDto,
  TranscriptMessageDto,
  SourceRatingDto,
  SourceRatingResultDto,
} from './dtos';
import {
  ChatSourceService,
  IChatGateway,
  type IChatSourceViewer,
} from '#/chat/domain';
import { FlatResponse } from './core';
import { BridleChatAuthGuard } from './guards/bridleChatAuth.guard';
import type { IChatAuthRequest } from './guards/bridleChatAuth.guard';
import {
  IFileGateway,
  TranscriptReaderService,
  TranscriptMessage,
} from '#/agent/file/domain';
import {
  SHARE_CLIENT_PREFIX,
  ShareLinkErrorCodes,
  ShareLinkService,
} from '#/agent/shareLink/domain';

/**
 * How long closing a conversation waits for the agent to push its files
 * (CLEAN-136). The hub's default for this call is 15 s, sized for an operator
 * pressing "Sync" in the file editor. Here a person is watching a button:
 * past five seconds they assume it broke, and "could not start a new chat"
 * with the conversation intact is the honest answer.
 */
const ARCHIVE_SYNC_TIMEOUT_MS = 5_000;

/** Shape multer gives us. Mirrors the local interface in reins/source. */
interface IUploadedFile {
  originalname: string;
  mimetype: string;
  size: number;
  buffer: Buffer;
}

/**
 * Who a requester is to the agent's request limits (CLEAN-224). A verified
 * JWT that carries an administrator's role belongs to an Owner or Admin, who
 * must be able to reach an agent that is at its limit. Everyone else —
 * signed-in users, share visitors, anonymous callers — is a visitor. Read
 * off the role the token states, not off the client id: an Admin's is their
 * own since CLEAN-236.
 */
function limitSourceOf(
  requester: IAttachmentRequester,
): 'visitor' | 'operator' {
  return isAdminRequester(requester) ? 'operator' : 'visitor';
}

/** A requester whose verified token carries an administrator's role. */
function isAdminRequester(requester: IAttachmentRequester): boolean {
  return requester.kind === 'jwt' && requester.isAdmin === true;
}

/**
 * The refusal for a full limit: 429 with the wait, in whole seconds rounded
 * up so it is never shorter than the real one. `Retry-After` is the standard
 * place a client library looks; the body says the same for callers that read
 * JSON only.
 */
function tooManyRequests(
  res: Response,
  retryAfterMs: number,
  window: 'minute' | 'hour' | 'day' | 'visitor',
): HttpException {
  const retryAfterSec = Math.max(1, Math.ceil(retryAfterMs / 1000));
  res.setHeader('Retry-After', String(retryAfterSec));
  return new HttpException(
    {
      code: 'RATE_LIMITED',
      message:
        window === 'visitor'
          ? "You have used today's messages for this chat."
          : 'This agent has reached its message limit.',
      retryAfterSec,
      window,
    },
    HttpStatus.TOO_MANY_REQUESTS,
  );
}

/**
 * The share-link header pair (CLEAN-66), documented on every chat route that
 * accepts it. Both are `required: false` on purpose: the same routes serve
 * console users on a Bearer token and — for the message routes — anonymous
 * embed visitors on no credential at all, so making either header mandatory
 * in the spec would be a lie AND would force it onto every generated client
 * call. They are only meaningful together.
 */
const ApiShareHeaders = () =>
  applyDecorators(
    ApiHeader({
      name: 'X-Share-Token',
      required: false,
      description:
        'Share-link token (`sl_…`) identifying a public share visitor. Send ' +
        'together with `X-Share-Visitor` instead of an `Authorization` ' +
        'bearer. Re-validated against the agent in the path on every ' +
        'request, so a revoked link stops working immediately.',
    }),
    ApiHeader({
      name: 'X-Share-Visitor',
      required: false,
      description:
        "The visitor's proof: a random value the share page made and the " +
        'browser keeps (22 to 64 url-safe characters). Required whenever ' +
        '`X-Share-Token` is sent. It opens the conversation it was first ' +
        'presented for and owns its attachments; only a hash of it is ' +
        'stored, and the name of the conversation is not built from it, so ' +
        'a name read off the console opens nothing.',
    }),
  );

/**
 * 401 body for a bearer that was offered but cannot be used (CLEAN-72). A
 * request with no credentials at all is NOT rejected here — it stays the
 * anonymous embed visitor.
 */
const BEARER_UNAUTHORIZED_DESCRIPTION =
  'A bearer token was offered but is expired or invalid, and no share ' +
  "headers were present. Body is `{ code: 'TOKEN_EXPIRED' | " +
  "'TOKEN_INVALID', message }` — the console renews via POST /auth/refresh " +
  'and retries once. Requests with no credentials stay anonymous.';

/** 403 body shared by every share-link rejection. */
const SHARE_FORBIDDEN_DESCRIPTION =
  'Share headers were offered but rejected — revoked, unknown or ' +
  'foreign-agent token, or a missing or malformed proof. Body is `{ code: ' +
  "'SHARE_LINK_INVALID' }` or `{ code: 'SHARE_VISITOR_INVALID' }`; the " +
  'second also answers a value that is the name of a conversation, which ' +
  'is never taken as a proof. A page loaded before visitors had a proof ' +
  'sends the id it kept instead, and is served for 24 hours after the ' +
  "release; after them it is `{ code: 'SHARE_PAGE_OUTDATED', message }` " +
  'until it is reloaded. Once that id was exchanged for a proof it is ' +
  "`{ code: 'SHARE_VISITOR_REPLACED', message }`, and when it is no " +
  "longer taken at all, `{ code: 'SHARE_VISITOR_EXPIRED', message }`. Never 401: a share " +
  'visitor has no account to log in to.';

/**
 * Channel namespaces the hub mints for visitors with no credential: `anon-`
 * on the websocket handshake, `http-` on the fire-and-forget route. Random,
 * so they stay readable by name (CLEAN-175 FR-007).
 */
const OPEN_CHANNEL_PREFIXES = ['anon-', 'http-'] as const;

@ApiTags('bridle')
// The embedded widget, served to visitors on customer sites. Every route here
// resolves its own identity (console JWT, embed JWT, share headers, or the
// anonymous fallback) through resolveRequester and BridleChatAuthGuard, so
// the global JWT guard would only turn anonymous visitors away. @Public()
// preserves the per-route rules; transcript access is decided per channel in
// requireChannelAccess (CLEAN-175).
@Public()
@Controller('api/agent')
export class BridleController {
  private readonly logger = new Logger(BridleController.name);

  constructor(
    private readonly hub: IBridleGateway,
    private readonly jwt: JwtService,
    @Inject(forwardRef(() => IFileGateway))
    private readonly fileGateway: IFileGateway,
    @Inject(forwardRef(() => TranscriptReaderService))
    private readonly transcriptReader: TranscriptReaderService,
    private readonly attachments: BridleAttachmentService,
    private readonly shareLinks: ShareLinkService,
    private readonly sync: BridleSyncService,
    @Inject(forwardRef(() => FileProposalService))
    private readonly proposals: FileProposalService,
    @Inject(forwardRef(() => IChatGateway))
    private readonly chats: IChatGateway,
    @Inject(forwardRef(() => ChatSourceService))
    private readonly chatSources: ChatSourceService,
    @Inject(forwardRef(() => SourceAccessService))
    private readonly sourceAccess: SourceAccessService,
    private readonly actingParty: ActingPartyService,
    private readonly reach: ConsoleReachService,
    // What the assistant offers the sender, for the wording of the turn
    // (CLEAN-240). Optional: a hub built without it says nothing.
    @Optional() private readonly assistant?: IActingAssistant,
  ) {}

  /**
   * The access lists on these routes (CLEAN-231): a console person whose
   * lists hide the agent is answered as if it did not exist. Nobody else is
   * asked: a share visitor, an embed token and an anonymous caller have no
   * session here and pass.
   */
  private async refuseHiddenAgent(
    session: IConsoleSession | null,
    agentId: string,
    req: Record<string, unknown>,
  ): Promise<void> {
    // A public agent stays open from its own addresses (RANCH-85).
    const origin = (req.headers as Record<string, unknown> | undefined)?.origin;
    if (!(await this.reach.admitsFrom(session, agentId, origin))) {
      throw new NotFoundException(CHAT_AGENT_NOT_FOUND);
    }
  }

  /**
   * The console session behind a request, when its bearer is a person's own
   * live token; null for anything else, a dead token included. For the
   * routes that do not otherwise need to know who is asking.
   */
  private async consoleSessionOfRequest(
    req: Record<string, unknown>,
  ): Promise<IConsoleSession | null> {
    const token = parseBearer(req.headers as ChatHeaders);
    const session = token
      ? consoleSessionOf(this.verifyJwt(token).payload)
      : null;
    // A session that was ended is a dead token like any other (RANCH-79).
    return session && !(await this.reach.ended(session)) ? session : null;
  }

  /**
   * Whether this is a console session of a person who manages that agent
   * (RANCH-79). The one question behind everything here that belongs to a
   * manager and to nobody else with a signed token: a share visitor's
   * conversation, another person's conversation, and how many browsers are
   * connected. The attachment rule asks the same of `ConsoleReachService`
   * (`BridleAttachmentService.fetchFor`). No session, no manager: an embed
   * token and an agent's service token manage nothing, whatever roles they
   * carry.
   */
  private managedBy(
    session: IConsoleSession | null | undefined,
    agentId: string,
  ): Promise<boolean> {
    return this.reach.manages(session, agentId);
  }

  /**
   * The acting token for one message of a console person (CLEAN-232), or
   * nothing for everyone else: an embed visitor, a share visitor, an
   * anonymous caller. Their turn carries no person and is a guest's.
   */
  private async actingFor(
    requester: IAttachmentRequester,
    agentId: string,
  ): Promise<{ acting: IBridleActing } | Record<string, never>> {
    const session = requester.console;
    if (requester.kind !== 'jwt' || !session) return {};
    try {
      const token = await this.actingParty.mint({
        userId: session.userId,
        agentId,
        sid: session.sid,
      });
      return {
        acting: {
          token,
          role: session.role,
          ...(await actingAssistantOf(this.assistant, agentId, {
            userId: session.userId,
            role: session.role,
          })),
        },
      };
    } catch (err) {
      // The message still goes; without a token the turn is a guest's,
      // which is the safe side to fail on.
      this.logger.warn(
        `Acting token could not be minted: agentId=${agentId}: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
      return {};
    }
  }

  /**
   * Resolve a STABLE client identity for HTTP chat calls, the same way the WS
   * client handler does: verify the Bearer JWT the app already sends and use its
   * `sub` (or `admin` for owners/admins). A stable id is essential — the agent
   * runtime keys access-approval AND session history on this id, so a fresh id
   * per request re-triggers the "send the owner your code" flow on every message
   * and scatters history across throwaway channels. Anonymous callers (no
   * token at all) come back as `{ clientId: null, kind: 'anonymous' }` and the
   * caller mints a per-request throwaway id.
   *
   * A bearer that IS offered but cannot be used (expired, forged, no usable
   * subject) is a 401 `{ code }` — never a silent demotion to anonymous: the
   * person would keep chatting as a stranger with no history (CLEAN-72). The
   * one exception mirrors `BridleChatAuthGuard`: when share headers ride along,
   * the dead console token is ignored and the share branch decides.
   *
   * A share-link visitor is identified instead by the `X-Share-Token` +
   * `X-Share-Visitor` pair, re-validated against this `agentId` on every single
   * request so a revoked link stops the very next message (research.md R4).
   * The second header is the visitor's proof, and the identity is the
   * conversation it opens as `ShareLinkService` answers it, never a name
   * built from the header (RANCH-79).
   * That branch never degrades to the anonymous fallback: once a share token is
   * offered at all — an empty header counts — a bad one is a 403 `{ code }`
   * from `authorizeChat` rather than a silent demotion to a throwaway id; the
   * visitor must be told their link died, not quietly handed a fresh
   * conversation.
   *
   * The KIND travels with the id, because callers downstream need it and must
   * never re-derive it from the shape of the string.
   */
  private async resolveRequester(
    req: Record<string, unknown>,
    agentId: string,
  ): Promise<IAttachmentRequester> {
    const headers = req.headers as ChatHeaders;

    const shareOffered = hasShareToken(headers);
    const token = parseBearer(headers);
    if (token) {
      const verified = this.verifyJwt(token);
      const session = consoleSessionOf(verified.payload);
      // A console session that was ended is an unusable token from that
      // moment, though it still verifies (RANCH-79). Asked before the
      // lists: the session is over whatever they say.
      const over = await this.reach.ended(session);
      const identity = over ? null : clientIdFromJwtPayload(verified.payload);
      if (identity) {
        // The person apart from the channel (CLEAN-80) — same as the socket
        // handshake does, so a message sent over HTTP carries the same
        // identity as one sent over the socket.
        const sub = verified.payload?.sub;
        const email = verified.payload?.email;
        const user =
          typeof sub === 'string' && sub
            ? {
                id: sub,
                ...(typeof email === 'string' && email ? { email } : {}),
              }
            : undefined;
        await this.refuseHiddenAgent(session, agentId, req);
        return {
          clientId: identity.clientId,
          kind: 'jwt',
          ...(identity.isAdmin ? { isAdmin: true } : {}),
          ...(user ? { user } : {}),
          ...(session ? { console: session } : {}),
        };
      }
      if (!shareOffered) {
        // In its own words, with the code the consoles renew on.
        if (over) throw sessionEnded();
        throw unauthorized(
          verified.error
            ? classifyJwtError(verified.error)
            : AuthErrorCodes.TokenInvalid,
        );
      }
    }

    if (shareOffered) {
      const clientId = await resolveShareIdentity(
        headers,
        agentId,
        this.shareLinks,
      );
      return { clientId, kind: 'share' };
    }

    return { clientId: null, kind: 'anonymous' };
  }

  private verifyJwt(token: string): {
    payload: Record<string, unknown> | null;
    error?: unknown;
  } {
    try {
      const payload = this.jwt.verify<Record<string, unknown>>(token);
      // An acting token names the person a tool call is made for; as a chat
      // credential it is an invalid token (CLEAN-232).
      if (isCallToken(payload)) return { payload: null };
      return { payload };
    } catch (error) {
      return { payload: null, error };
    }
  }

  /**
   * The channel a transcript route is about: the one named, or the
   * requester's own. The default used to be the literal `admin`, when that
   * was every administrator's conversation; it is only the Owner's now, and
   * an Admin who names no channel means their own (CLEAN-236). A caller with
   * no identity gets `admin` as before, and is refused by the access check.
   */
  private async channelOf(
    req: Record<string, unknown>,
    agentId: string,
    named: string | undefined,
  ): Promise<string> {
    const wanted = (named ?? '').trim();
    if (wanted) return wanted;
    const requester = await this.resolveRequester(req, agentId);
    return requester.clientId ?? OWNER_CLIENT_ID;
  }

  /**
   * Gate the transcript routes (read, reset, archive) on who owns the channel.
   *
   * `channel` is caller-chosen and the controller is public, so the name
   * alone must never open a conversation. Three namespaces, three rules:
   *
   *   - `share-…`: that very visitor (share headers: the link's token and
   *     the proof whose conversation this is, RANCH-79), or a console
   *     session of a person who manages the agent; everyone else gets
   *     `SHARE_LINK_INVALID`, the same 403 whether or not the channel
   *     exists. It used to be the visitor or any verified token, which let
   *     an embed token, another agent's service token and a console person
   *     who does not manage the agent read and erase a visitor's
   *     conversation (RANCH-79). "Manages", not "is an Admin": a User
   *     manages the agents they created.
   *   - `anon-…` and `http-…`: minted by the hub itself for visitors who hold
   *     no credential at all, random and unguessable, so they stay open as
   *     before (specs/010 research R8, CLEAN-175 FR-007). Closing them would
   *     cost the anonymous widget its history on reload.
   *   - anything else is somebody's own conversation: an embed visitor
   *     (`wslid-…`), a console person's id, or `admin`, the Owner's. Only a
   *     JWT whose chat identity is that very id may touch it, or an
   *     administrator who manages the agent (CLEAN-236). Everyone else gets
   *     `CHANNEL_FORBIDDEN`, the same 403 for an existing and a missing
   *     channel, and nothing is read first. A WSLID is a known identifier,
   *     so without this any visitor could read and erase another visitor's
   *     conversation (CLEAN-175).
   *
   * "An administrator who manages the agent" used to be "any Owner or
   * Admin", by way of the client id they all shared. An Admin now reads
   * another person's conversation with an agent they manage, the Owner's
   * included, and nothing of the Ranch admin agent's, which only the Owner
   * manages. An embed token minted with an administrator's role reads its
   * own channel and no other: it has no person behind it to manage anything.
   */
  private async requireChannelAccess(
    req: Record<string, unknown>,
    agentId: string,
    channel: string,
  ): Promise<void> {
    if (channel.startsWith(SHARE_CLIENT_PREFIX)) {
      const requester = await this.resolveRequester(req, agentId);
      if (requester.kind === 'share' && requester.clientId === channel) return;
      if (await this.managedBy(requester.console, agentId)) return;
      throw new ForbiddenException({ code: ShareLinkErrorCodes.LinkInvalid });
    }

    if (OPEN_CHANNEL_PREFIXES.some((prefix) => channel.startsWith(prefix))) {
      // Open to anybody who holds the name, as before. A console person
      // still does not read through an agent their lists hide (CLEAN-231).
      await this.refuseHiddenAgent(
        await this.consoleSessionOfRequest(req),
        agentId,
        req,
      );
      return;
    }

    const requester = await this.resolveRequester(req, agentId);
    if (requester.kind === 'jwt' && requester.clientId === channel) return;
    if (
      isAdminRequester(requester) &&
      (await this.managedBy(requester.console, agentId))
    ) {
      return;
    }
    throw new ForbiddenException({
      code: BridleChannelErrorCodes.ChannelForbidden,
    });
  }

  @ApiOperation({
    description:
      'Send a message to a agent (HTTP fallback — fire & forget). Accepts a ' +
      'bearer token or the share-link headers (`X-Share-Token` + ' +
      '`X-Share-Visitor`); with neither, the caller is the anonymous embed ' +
      'visitor and gets a throwaway channel.',
    operationId: 'sendBridleMessage',
  })
  @ApiBody({ type: SendMessageDto })
  @ApiShareHeaders()
  // Restated explicitly: the moment a route declares ANY @Api*Response, Nest
  // stops synthesising the default success entry, and the generated client
  // would lose its 2xx type.
  @ApiOkResponse({ description: 'Accepted and forwarded to the agent.' })
  @ApiUnauthorizedResponse({ description: BEARER_UNAUTHORIZED_DESCRIPTION })
  @ApiForbiddenResponse({ description: SHARE_FORBIDDEN_DESCRIPTION })
  @ApiBadRequestResponse({
    description:
      'An `attachmentIds` entry is unknown, unreadable or not owned by the ' +
      'caller.',
  })
  @FlatResponse()
  @Post(':agentId/message')
  @HttpCode(200)
  async sendMessage(
    @Param('agentId') agentId: string,
    @Req() req: Record<string, unknown>,
    @Body() body: SendMessageDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const requester = await this.resolveRequester(req, agentId);
    const clientId = requester.clientId ?? 'http-' + crypto.randomUUID();
    const base = body.parts ?? buildParts(body.text, body.images);
    const expanded = await this.attachments.expand(
      agentId,
      body.text,
      body.attachmentIds,
      requester,
    );
    const sent = this.hub.sendToAgent(
      clientId,
      agentId,
      expanded.text,
      [...base, ...expanded.parts],
      expanded.attachments,
      {
        source: limitSourceOf(requester),
        silentRefusal: true,
        // A visitor without an account is counted by address (RANCH-55);
        // req.ip is already the client behind the trusted proxies.
        ...(requester.kind !== 'jwt' && typeof req.ip === 'string'
          ? { visitorAddress: req.ip }
          : {}),
        // The requester, never a socket that happens to share the channel:
        // `user` and `acting` must name the same person (CLEAN-232), and so
        // must the word that an administrator is sending (CLEAN-236).
        user: requester.user ?? null,
        admin: isAdminRequester(requester),
        admitted: requester.kind === 'share',
        ...(await this.actingFor(requester, agentId)),
      },
    );
    if (sent.status === 'rejected' && sent.code === 'RATE_LIMITED') {
      throw tooManyRequests(res, sent.retryAfterMs, sent.window);
    }
    this.paceHeaders(res, agentId, requester);
    return { ok: true };
  }

  /**
   * Tell a caller that paces itself how much of the agent's tightest limit
   * window is left (CLEAN-224). Only a caller that presented a credential:
   * to an anonymous one these numbers would disclose the limit and the load.
   */
  private paceHeaders(
    res: Response,
    agentId: string,
    requester: IAttachmentRequester,
  ): void {
    if (requester.kind !== 'jwt') return;
    const left = this.hub.limitRemaining(agentId);
    if (!left) return;
    res.setHeader('X-RateLimit-Remaining', String(left.remaining));
    res.setHeader('X-RateLimit-Reset', String(left.resetSec));
  }

  @ApiOperation({
    description:
      'Send a message and wait for the agent response (synchronous). ' +
      'Accepts a bearer token or the share-link headers (`X-Share-Token` + ' +
      '`X-Share-Visitor`); with neither, the caller is the anonymous embed ' +
      'visitor and gets a throwaway channel.',
    operationId: 'sendBridleMessageSync',
  })
  @ApiBody({ type: SendMessageDto })
  @ApiShareHeaders()
  // Restated explicitly: the moment a route declares ANY @Api*Response, Nest
  // stops synthesising the default success entry, and the generated client
  // would lose its 2xx type.
  @ApiOkResponse({
    description:
      "The agent's reply (`{ text, messageId, ts }`), or a timeout notice " +
      'after 120s.',
  })
  @ApiUnauthorizedResponse({ description: BEARER_UNAUTHORIZED_DESCRIPTION })
  @ApiForbiddenResponse({ description: SHARE_FORBIDDEN_DESCRIPTION })
  @ApiBadRequestResponse({
    description:
      'An `attachmentIds` entry is unknown, unreadable or not owned by the ' +
      'caller.',
  })
  @FlatResponse()
  @Post(':agentId/message/sync')
  @HttpCode(200)
  async sendMessageSync(
    @Param('agentId') agentId: string,
    @Req() req: Record<string, unknown>,
    @Body() body: SendMessageDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const requester = await this.resolveRequester(req, agentId);
    const clientId = requester.clientId ?? 'sync-' + crypto.randomUUID();

    const base = body.parts ?? buildParts(body.text, body.images);
    // Expanding before the send keeps the failure ordering sane: a bad or
    // missing attachment rejects the request instead of leaving the caller
    // waiting out the 120s timeout for a message the agent never got.
    const expanded = await this.attachments.expand(
      agentId,
      body.text,
      body.attachmentIds,
      requester,
    );

    const reply = await this.sync.sendAndAwait({
      agentId,
      clientId,
      text: expanded.text,
      parts: [...base, ...expanded.parts],
      attachments: expanded.attachments,
      ...(requester.user ? { user: requester.user } : {}),
      ...(await this.actingFor(requester, agentId)),
      source: limitSourceOf(requester),
      isAdmin: isAdminRequester(requester),
      admitted: requester.kind === 'share',
      ...(requester.kind !== 'jwt' && typeof req.ip === 'string'
        ? { visitorAddress: req.ip }
        : {}),
    });

    // The agent's limit was full: answered at once, as a refusal a caller can
    // tell apart from every other failure and act on (CLEAN-224).
    if (reply.rateLimited) {
      throw tooManyRequests(
        res,
        reply.rateLimited.retryAfterMs,
        reply.rateLimited.window,
      );
    }
    this.paceHeaders(res, agentId, requester);

    return {
      // This route has always answered a timeout with a sentence in the
      // reply body rather than an error status; kept verbatim so no caller
      // has to learn a new shape.
      text:
        reply.timedOut && !reply.text
          ? 'Timeout: no response from agent'
          : reply.text,
      messageId: reply.messageId,
      ts: reply.ts,
    };
  }

  /**
   * Upload one attachment for a later message.
   *
   * `BridleChatAuthGuard` is declared explicitly here, and it matters: it is
   * NOT a global guard in this API, and the rest of this controller is
   * deliberately unguarded so the embeddable widget's anonymous visitors can
   * reach the hub. A route added here without the guard would publish every
   * uploaded file to anyone who asks. The guard admits the two identities chat
   * has — a console bearer token, or a share link's header pair — and leaves
   * whichever one it found on `req.chatAuth` — id AND kind together, so this
   * handler never has to guess either.
   *
   * That id is stamped onto the object as its `owner`, which is what stops one
   * share visitor from reading another's files back out (see `fetchFor`).
   *
   * One file per request rather than a batch, so each attachment reports its
   * own progress and its own failure in the compose area.
   */
  @ApiOperation({
    description:
      'Upload a chat attachment. Returns the id the send call references ' +
      'via `attachmentIds`. Requires a bearer token or the share-link ' +
      'headers (`X-Share-Token` + `X-Share-Visitor`).',
    operationId: 'uploadBridleAttachment',
  })
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['file'],
      properties: { file: { type: 'string', format: 'binary' } },
    },
  })
  @ApiOkResponse({ type: BridleAttachmentDto })
  @ApiShareHeaders()
  @ApiUnauthorizedResponse({
    description:
      'No usable credential: no bearer token and no share headers, or a ' +
      'bearer that fails verification with no share headers to fall back on.',
  })
  @ApiForbiddenResponse({ description: SHARE_FORBIDDEN_DESCRIPTION })
  @ApiBadRequestResponse({
    description:
      'No `file` field, an empty file, an unsupported type, or a file over ' +
      'the size limit.',
  })
  @FlatResponse()
  @UseGuards(BridleChatAuthGuard)
  @Post(':agentId/attachment')
  @HttpCode(200)
  @UseInterceptors(
    FileInterceptor('file', { limits: { fileSize: MAX_ATTACHMENT_BYTES } }),
  )
  async uploadAttachment(
    @Param('agentId') agentId: string,
    @Req() req: IChatAuthRequest,
    @UploadedFile() file?: IUploadedFile,
  ): Promise<BridleAttachmentDto> {
    const auth = this.requireChatAuth(req);
    if (!file) {
      throw new BadRequestException('A file is required (field "file")');
    }
    return this.attachments.upload({
      agentId,
      name: file.originalname,
      mimeType: file.mimetype,
      body: file.buffer,
      owner: auth.clientId,
    });
  }

  /**
   * The identity `BridleChatAuthGuard` proved, or a hard 401.
   *
   * A guarded handler must never run with an absent identity: silently
   * treating that as "not a share visitor" is how an ownership check gets
   * skipped for the one caller nobody could identify.
   */
  private requireChatAuth(req: IChatAuthRequest): IChatAuth {
    if (!req.chatAuth?.clientId) {
      throw new UnauthorizedException('Missing access token');
    }
    return req.chatAuth;
  }

  /**
   * Serve an attachment back to the browser.
   *
   * `@Res()` bypasses the global `{ success, data }` envelope so the raw bytes
   * go out with their own headers — the same pattern as the chat, template and
   * agent-file exports. Guarded for the same reason as the upload above.
   *
   * Share visitors are additionally owner-checked: `fetchFor` hands back null
   * for someone else's file, which lands on the same 404 as a deleted one, so
   * a leaked id tells a visitor nothing. A signed caller reads what they
   * uploaded and objects stored before `owner` existed; any object of the
   * agent only as a console session of a person who manages it (RANCH-79).
   */
  @ApiOperation({
    description:
      'Download a chat attachment. Streams the stored bytes with their ' +
      'original content type. Requires a bearer token or the share-link ' +
      'headers (`X-Share-Token` + `X-Share-Visitor`). A caller reads the ' +
      'attachments they uploaded themselves; a console session of a person ' +
      'who manages the agent reads any attachment of it.',
    operationId: 'getBridleAttachment',
  })
  @ApiShareHeaders()
  @ApiOkResponse({
    description:
      'The stored bytes, with the original content type and an `inline` ' +
      'Content-Disposition.',
  })
  @ApiUnauthorizedResponse({
    description:
      'No usable credential: no bearer token and no share headers, or a ' +
      'bearer that fails verification with no share headers to fall back on.',
  })
  @ApiForbiddenResponse({ description: SHARE_FORBIDDEN_DESCRIPTION })
  @ApiNotFoundResponse({
    description:
      'No such attachment — or one the caller may not read, which answers ' +
      'with the same 404 so a leaked id reveals nothing.',
  })
  @UseGuards(BridleChatAuthGuard)
  @Get(':agentId/attachment/:attachmentId')
  async downloadAttachment(
    @Param('agentId') agentId: string,
    @Param('attachmentId') attachmentId: string,
    @Req() req: IChatAuthRequest,
    @Res() res: Response,
  ): Promise<void> {
    const stored = await this.attachments.fetchFor(
      agentId,
      attachmentId,
      this.requireChatAuth(req),
    );
    if (!stored) {
      // The UI renders this as an explicit "no longer available" state rather
      // than a broken image.
      throw new NotFoundException(`Attachment ${attachmentId} not found`);
    }

    // The type is the one the upload recorded. An image, a PDF or plain text
    // may be shown; every other accepted type is a download the browser will
    // not interpret.
    await sendStoredContent(res, {
      body: stored.body,
      storedType: stored.mimeType,
      filename: stored.name,
      wantInline: true,
    });
  }

  // ── Sources (CLEAN-138) ───────────────────────────────────────
  // A reader addresses a source by the citation — message id and number —
  // never by the knowledge source's own id. The same guard that serves
  // attachments resolves console users, admins and share visitors; the
  // SourceAccessService answers whether this reader may open or rate it.

  @ApiOperation({
    description:
      'Open the document behind a cited knowledge source (CLEAN-138). Only for the reader the answer was sent to (or the platform team), only while the knowledge base lets readers open its documents, and only while the source exists. Web sources are opened by their address and have no document here.',
    operationId: 'openBridleCitedSource',
  })
  @ApiShareHeaders()
  @ApiProduces('application/octet-stream')
  @ApiForbiddenResponse({
    description:
      'The knowledge base does not let readers open its documents (`READER_ACCESS_CLOSED`), or ' +
      SHARE_FORBIDDEN_DESCRIPTION,
  })
  @ApiNotFoundResponse({
    description:
      'No such citation for this reader — including one that belongs to someone else, which answers with the same 404 so a guessed id reveals nothing.',
  })
  @ApiGoneResponse({
    description:
      'The knowledge source was deleted after it was cited (`SOURCE_GONE`).',
  })
  @UseGuards(BridleChatAuthGuard)
  @Get(':agentId/message/:messageId/source/:n/content')
  async openCitedSource(
    @Param('agentId') agentId: string,
    @Param('messageId') messageId: string,
    @Param('n', ParseIntPipe) n: number,
    @Query() query: SourceContentQueryDto,
    @Req() req: IChatAuthRequest,
    @Res() res: Response,
  ): Promise<void> {
    const content = await this.sourceAccess.openCited(
      agentId,
      messageId,
      n,
      this.sourceViewer(req),
    );
    // A knowledge source is whatever someone uploaded: shown only when its
    // type is one a browser renders harmlessly, a download otherwise.
    await sendStoredContent(res, {
      body: content.body,
      storedType: content.contentType,
      filename: content.filename,
      wantInline: (query.disposition ?? 'inline') === 'inline',
      contentLength: content.contentLength,
    });
  }

  @ApiOperation({
    description:
      'Like or dislike a cited knowledge source (CLEAN-138): one verdict per reader, source and answer; sending the other value flips it. Web sources cannot be rated.',
    operationId: 'rateBridleCitedSource',
  })
  @ApiShareHeaders()
  @ApiOkResponse({ type: SourceRatingResultDto })
  @ApiNotFoundResponse({ description: 'No such citation for this reader.' })
  @ApiGoneResponse({
    description:
      'The knowledge source was deleted after it was cited (`SOURCE_GONE`).',
  })
  @UseGuards(BridleChatAuthGuard)
  @Put(':agentId/message/:messageId/source/:n/rating')
  async rateCitedSource(
    @Param('agentId') agentId: string,
    @Param('messageId') messageId: string,
    @Param('n', ParseIntPipe) n: number,
    @Body() body: SourceRatingDto,
    @Req() req: IChatAuthRequest,
  ): Promise<SourceRatingResultDto> {
    return this.sourceAccess.rateCited(
      agentId,
      messageId,
      n,
      this.sourceViewer(req),
      body.rating,
    );
  }

  @ApiOperation({
    description:
      'Withdraw the reader’s rating of a cited source (CLEAN-138). Nothing to withdraw is still 204.',
    operationId: 'unrateBridleCitedSource',
  })
  @ApiShareHeaders()
  @ApiNoContentResponse()
  @UseGuards(BridleChatAuthGuard)
  @HttpCode(204)
  @Delete(':agentId/message/:messageId/source/:n/rating')
  async unrateCitedSource(
    @Param('agentId') agentId: string,
    @Param('messageId') messageId: string,
    @Param('n', ParseIntPipe) n: number,
    @Req() req: IChatAuthRequest,
  ): Promise<void> {
    await this.sourceAccess.unrateCited(
      agentId,
      messageId,
      n,
      this.sourceViewer(req),
    );
  }

  /** The guard's identity as the chat slice wants it; `isAdmin` only ever comes from a verified token that carries the role. */
  private sourceViewer(req: IChatAuthRequest): IChatSourceViewer {
    const auth = this.requireChatAuth(req);
    return {
      clientId: auth.clientId,
      isAdmin: auth.kind === 'jwt' && auth.isAdmin === true,
    };
  }

  // The three status routes are public: a widget asks whether the agent is
  // there before it opens a socket. How many browsers are connected is how
  // many people are talking to the agent right now, and that is for a
  // console session of a person who manages it (RANCH-79). The count of the
  // whole installation has no such person and is told to nobody.

  @ApiOperation({
    description:
      'Check overall hub status: whether the hub answers and whether any ' +
      'agent runtime is connected. Carries no count of connected browsers.',
    operationId: 'bridleHealth',
  })
  @FlatResponse()
  @ApiOkResponse({ type: BridleHealthDto })
  @Get('health')
  async health(): Promise<BridleHealthDto> {
    const { ok, agentConnected } = this.hub.health();
    return { ok, agentConnected };
  }

  @ApiOperation({
    description:
      'Check agent connection status. `browserClients` is present only for ' +
      'a console session of a person who manages the agent.',
    operationId: 'bridleAgentHealth',
  })
  @FlatResponse()
  @ApiOkResponse({ type: BridleAgentHealthDto })
  @Get(':agentId/health')
  async agentHealth(
    @Param('agentId') agentId: string,
    @Req() req: Record<string, unknown>,
  ): Promise<BridleAgentHealthDto> {
    const session = await this.consoleSessionOfRequest(req);
    await this.refuseHiddenAgent(session, agentId, req);
    const { browserClients, ...status } = this.hub.agentHealth(agentId);
    return (await this.managedBy(session, agentId))
      ? { ...status, browserClients }
      : status;
  }

  @ApiOperation({
    description:
      'List all connected agents. `clients` is present only on the agents ' +
      'the caller manages, as a console session.',
    operationId: 'listAgents',
  })
  @FlatResponse()
  @ApiOkResponse({ type: [BridleConnectedAgentDto] })
  @Get('list')
  async listAgents(
    @Req() req: Record<string, unknown>,
  ): Promise<BridleConnectedAgentDto[]> {
    const session = await this.consoleSessionOfRequest(req);
    // Filtered for a console person whose lists hide some (CLEAN-231).
    const reached = await this.reach.reached(
      session,
      this.hub.listAgents(),
      (agent) => agent.agentId,
    );
    return Promise.all(
      reached.map(async ({ agentId, clients }) =>
        (await this.managedBy(session, agentId))
          ? { agentId, clients }
          : { agentId },
      ),
    );
  }

  @ApiOperation({
    description:
      "Replay the persisted chat transcript for an agent (read from the agent runtime's data/sessions/bridle:<channel>.jsonl). Paginated tail-first: omit `cursor` for the latest `limit` messages; pass the returned `nextCursor` to fetch older pages. Live updates still arrive via /ws/client. A `share-<visitorId>` channel is restricted: only that visitor's own share headers, or the console session of a person who manages the agent, are accepted (403 `SHARE_LINK_INVALID` otherwise). A channel named by a JWT subject (an embed visitor, or a console user's id) is restricted to the bearer with that subject or to an admin (403 `CHANNEL_FORBIDDEN` otherwise, whether or not the channel exists). Anonymous `anon-…` and `http-…` channels stay open.",
    operationId: 'getBridleTranscript',
  })
  @ApiShareHeaders()
  @ApiForbiddenResponse({ description: SHARE_FORBIDDEN_DESCRIPTION })
  @FlatResponse()
  @ApiOkResponse({ type: TranscriptResponseDto })
  @Get(':agentId/transcript')
  async transcript(
    @Param('agentId') agentId: string,
    @Req() req: Record<string, unknown>,
    @Query() query: TranscriptQueryDto,
  ): Promise<TranscriptResponseDto> {
    const channel = await this.channelOf(req, agentId, query.channel);
    await this.requireChannelAccess(req, agentId, channel);
    const limit = query.limit ?? 50;
    const path = `data/sessions/bridle:${channel}.jsonl`;

    let all: TranscriptMessage[];
    try {
      // Byte-identical to the previous inline reader: user/assistant only, raw
      // order (no transient filtering). The admin chat-history view uses the
      // same service but opts into summaries + hygiene.
      all = await this.transcriptReader.read(agentId, path, {
        types: ['user', 'assistant'],
        filterTransient: false,
      });
    } catch (err) {
      const getStatus = (err as { getStatus?: () => number }).getStatus;
      const status =
        typeof getStatus === 'function'
          ? getStatus.call(err)
          : ((err as { status?: number; statusCode?: number }).status ??
            (err as { statusCode?: number }).statusCode);
      if (status !== 404) {
        this.logger.warn(
          `Transcript read failed for ${agentId}/${channel}: ${(err as Error).message}`,
        );
      }
      return {
        messages: [],
        channel,
        nextCursor: null,
        hasMore: false,
        proposals: await this.proposalsFor(agentId, channel, []),
      };
    }

    const { messages, nextCursor, hasMore } = TranscriptReaderService.page(
      all,
      query.cursor,
      limit,
    );
    // Sources (CLEAN-138) come from the hub's own citation record, not the
    // runtime file: the record outlives the runtime compacting its
    // transcript, and `canOpen` depends on who is asking. "Who" is the
    // authenticated requester, never the `channel` query string — an admin
    // identity comes only from a token that carries the role; an anonymous
    // caller matches no citation row.
    const requester = await this.resolveRequester(req, agentId);
    const viewer: IChatSourceViewer = {
      clientId: requester.clientId ?? '',
      isAdmin: isAdminRequester(requester),
    };
    return {
      messages: await this.chatSources.attach(
        messages as TranscriptMessageDto[],
        viewer,
      ),
      channel,
      nextCursor,
      hasMore,
      proposals: await this.proposalsFor(agentId, channel, messages),
    };
  }

  /**
   * File change proposals raised in this chat (CLEAN-112): the ones created
   * inside the page's time window, plus every pending one so an unanswered
   * card is never lost to paging. A failure here must not break the replay.
   */
  private async proposalsFor(
    chatAgentId: string,
    channel: string,
    page: Array<{ ts: number }>,
  ): Promise<FileChangeProposalDto[]> {
    try {
      const stamps = page.map((m) => m.ts).filter((t) => Number.isFinite(t));
      const since = stamps.length ? new Date(Math.min(...stamps)) : undefined;
      const rows = await this.proposals.listForChat(chatAgentId, channel, {
        since,
        includePending: true,
      });
      const views = await this.proposals.toViews(rows);
      return views.map((v) => ({
        ...v,
        summary: v.summary as unknown as FileChangeProposalDto['summary'],
        result: v.result as unknown as FileChangeProposalDto['result'],
      }));
    } catch (err) {
      this.logger.warn(
        `Proposals lookup failed for ${chatAgentId}/${channel}: ${(err as Error).message}`,
      );
      return [];
    }
  }

  @ApiOperation({
    description:
      "Delete the persisted chat transcript for an agent/channel. Used to start a fresh chat: the running agent is told to drop its own copy, and every browser that has the conversation open is told it was reset (`conversation_reset`). Nothing is kept — to keep the conversation, use `POST …/transcript/archive`. A `share-<visitorId>` channel is restricted: only that visitor's own share headers, or the console session of a person who manages the agent, are accepted (403 `SHARE_LINK_INVALID` otherwise). A channel named by a JWT subject (an embed visitor, or a console user's id) is restricted to the bearer with that subject or to an admin (403 `CHANNEL_FORBIDDEN` otherwise, whether or not the channel exists). Anonymous `anon-…` and `http-…` channels stay open.",
    operationId: 'resetBridleTranscript',
  })
  @ApiQuery({
    name: 'channel',
    required: false,
    description: 'Session channel — defaults to "admin".',
  })
  @ApiShareHeaders()
  @ApiNoContentResponse({
    description: 'Transcript deleted, or there was nothing to delete.',
  })
  @ApiForbiddenResponse({ description: SHARE_FORBIDDEN_DESCRIPTION })
  @FlatResponse()
  @Delete(':agentId/transcript')
  @HttpCode(204)
  async resetTranscript(
    @Param('agentId') agentId: string,
    @Req() req: Record<string, unknown>,
    @Query('channel') channelRaw?: string,
  ): Promise<void> {
    const channel = await this.channelOf(req, agentId, channelRaw);
    await this.requireChannelAccess(req, agentId, channel);
    const path = `data/sessions/bridle:${channel}.jsonl`;
    try {
      await this.fileGateway.delete(agentId, path);
    } catch (err) {
      this.logger.warn(
        `Transcript reset failed for ${agentId}/${channel}: ${(err as Error).message}`,
      );
      return;
    }
    // The index row IS the conversation's record, so it goes with the file.
    // Left behind, both consoles went on listing a conversation with its old
    // counts that opened empty (CLEAN-272). Not fatal: the reconcile removes
    // a row without a file, and failing here would leave the reset half done.
    try {
      await this.chats.deleteSession(agentId, `bridle:${channel}`);
    } catch (err) {
      this.logger.warn(
        `Transcript reset: index row not removed for ${agentId}/${channel}: ${(err as Error).message}`,
      );
    }
    // The agent drops its own local/in-memory copy — S3FileGateway only
    // touched the S3 mirror, and the running pod would otherwise re-upload its
    // still-intact local session file on the next local change — and every
    // browser on the conversation is told, so a console that keeps its own
    // copy empties with it (CLEAN-136).
    this.hub.resetConversation(agentId, channel);
  }

  @ApiOperation({
    description:
      'Close the current conversation and start a new one ("New chat"). The live JSONL is moved to a timestamped sibling (`bridle:<channel>.<iso-ts>.archived.jsonl`), its row in the chat index moves with it, the running agent is told to forget the conversation and every browser that has it open is told it was reset. Refused, with nothing changed, while a real reset cannot be guaranteed: 409 `AGENT_OFFLINE` when the agent is not connected, 409 `TURN_IN_PROGRESS` while it is still answering, 503 `SYNC_FAILED` when it did not push its files in time. Answers `{}` when there was nothing to close — the conversation is reset either way. A `share-<visitorId>` channel is restricted: only that visitor\'s own share headers, or the console session of a person who manages the agent, are accepted (403 `SHARE_LINK_INVALID` otherwise). A channel named by a JWT subject (an embed visitor, or a console user\'s id) is restricted to the bearer with that subject or to an admin (403 `CHANNEL_FORBIDDEN` otherwise, whether or not the channel exists). Anonymous `anon-…` and `http-…` channels stay open.',
    operationId: 'archiveBridleTranscript',
  })
  @ApiQuery({
    name: 'channel',
    required: false,
    description: 'Session channel — defaults to "admin".',
  })
  @ApiShareHeaders()
  @ApiOkResponse({ type: ArchiveTranscriptResponseDto })
  @ApiConflictResponse({
    description:
      '`AGENT_OFFLINE` — the agent is not connected and cannot be told to ' +
      'forget; `TURN_IN_PROGRESS` — the agent is still answering. Nothing ' +
      'was changed.',
  })
  @ApiServiceUnavailableResponse({
    description:
      '`SYNC_FAILED` — the agent did not push its files in time, so the ' +
      'conversation could not be saved complete. Nothing was changed.',
  })
  @ApiForbiddenResponse({ description: SHARE_FORBIDDEN_DESCRIPTION })
  @FlatResponse()
  @Post(':agentId/transcript/archive')
  @HttpCode(200)
  async archiveTranscript(
    @Param('agentId') agentId: string,
    @Req() req: Record<string, unknown>,
    @Query('channel') channelRaw?: string,
  ): Promise<ArchiveTranscriptResponseDto> {
    const channel = await this.channelOf(req, agentId, channelRaw);
    await this.requireChannelAccess(req, agentId, channel);
    const livePath = `data/sessions/bridle:${channel}.jsonl`;

    // Nothing below changes anything until the old conversation is safely
    // set aside. The three refusals come first for that reason: a reset the
    // agent cannot be told about, or one that races a running answer, would
    // show an empty chat over a conversation that is still alive.
    if (!this.hub.isAgentConnected(agentId)) {
      throw new ConflictException({
        code: BridleResetErrorCodes.AgentOffline,
      });
    }
    if (this.hub.isTurnOpen(agentId, channel)) {
      throw new ConflictException({
        code: BridleResetErrorCodes.TurnInProgress,
      });
    }

    // Storage trails the agent's own file by its sync delay. Without this
    // push the closed conversation would miss its last exchange — or look
    // empty and never be closed at all. No turn is open, so the file is
    // quiescent and one push captures everything.
    const pushStartedAt = Date.now();
    try {
      const pushed = await this.hub.syncAgent(agentId, ARCHIVE_SYNC_TIMEOUT_MS);
      if (!pushed.agentOnline) throw new Error('agent left the hub');
    } catch (err) {
      this.logger.warn(
        `Transcript archive: agent push failed for ${agentId}/${channel} after ${Date.now() - pushStartedAt}ms: ${(err as Error).message}`,
      );
      throw new ServiceUnavailableException({
        code: BridleResetErrorCodes.SyncFailed,
      });
    }
    this.logger.log(
      `Transcript archive: agent pushed its files in ${Date.now() - pushStartedAt}ms (${agentId}/${channel})`,
    );

    // Read current — NotFound is expected (nothing to archive yet);
    // everything else we want to see in logs so a silent {} doesn't
    // mask a real bug. Same treatment downstream.
    let content: string | undefined;
    try {
      const current = await this.fileGateway.read(agentId, livePath);
      content = current.content;
    } catch (err) {
      const e = err as { status?: number; message?: string };
      // NestJS NotFoundException carries .status = 404
      if (e?.status === 404) {
        this.logger.log(
          `Transcript archive: nothing to archive (${agentId}/${channel})`,
        );
        // Nothing to keep is still a reset: the agent must forget.
        this.hub.resetConversation(agentId, channel);
        return {};
      }
      this.logger.warn(
        `Transcript archive read failed for ${agentId}/${channel}: ${e?.message ?? String(err)}`,
      );
      throw err;
    }

    if (!content || !content.trim()) {
      this.logger.log(
        `Transcript archive: empty content (${agentId}/${channel})`,
      );
      this.hub.resetConversation(agentId, channel);
      return {};
    }

    // Timestamp suffix friendly to filesystems that disallow ':' in
    // names. Date.now() is fine here — request-time code, not a
    // workflow script.
    const ts = new Date().toISOString().replace(/[:.]/g, '-');
    const archivedPath = `data/sessions/bridle:${channel}.${ts}.archived.jsonl`;

    try {
      // saveRaw bypasses the .md/.json editable-extension guard — that
      // guard is for the user-facing file editor, not for internal
      // controllers archiving a .jsonl transcript.
      await this.fileGateway.saveRaw(agentId, archivedPath, content);
    } catch (err) {
      this.logger.warn(
        `Transcript archive save failed for ${agentId}/${channel} → ${archivedPath}: ${(err as Error).message}`,
      );
      throw err;
    }

    try {
      // Now that the archive exists, drop the live file.
      await this.fileGateway.delete(agentId, livePath);
    } catch (err) {
      this.logger.warn(
        `Transcript archive delete-live failed for ${agentId}/${channel}: ${(err as Error).message}`,
      );
      // Take the copy back: the conversation is still live, and a retry
      // would otherwise leave two closed conversations for one.
      try {
        await this.fileGateway.delete(agentId, archivedPath);
      } catch (undoErr) {
        this.logger.warn(
          `Transcript archive: could not remove ${archivedPath} after the failed delete: ${(undoErr as Error).message}`,
        );
      }
      throw err;
    }

    this.logger.log(
      `Transcript archived for ${agentId}/${channel} → ${archivedPath} (${content.length} bytes)`,
    );

    // The index row IS the conversation's record — id, ratings, summary — so
    // it moves with the file. Not fatal: reconciliation repairs the index,
    // and failing here would leave the reset half done.
    try {
      await this.chats.archiveSession(
        agentId,
        `bridle:${channel}`,
        `bridle:${channel}.${ts}.archived`,
      );
    } catch (err) {
      this.logger.warn(
        `Transcript archive: index move failed for ${agentId}/${channel}: ${(err as Error).message}`,
      );
    }

    // Last, and only now: the agent drops its own copy (it would otherwise
    // re-upload its local session file and bring the history back) and every
    // browser on the conversation is told it was reset.
    this.hub.resetConversation(agentId, channel);
    return { archivedPath };
  }
}
