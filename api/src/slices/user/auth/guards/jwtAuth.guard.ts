import {
  CanActivate,
  ExecutionContext,
  Injectable,
  Logger,
} from '@nestjs/common';
import { ModuleRef, Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { Request, Response } from 'express';
import { SessionService } from '#/user/session/domain/session.service';
import {
  AuthErrorCodes,
  classifyJwtError,
  IAuthTokenPayload,
  isCallToken,
  isEmbedToken,
  isPurposeToken,
  sessionEnded,
  unauthorized,
} from '../domain/auth.types';
import { PUBLIC_METADATA_KEY } from './public.decorator';
import { CLIENT_KEY_METADATA_KEY } from './acceptsClientKey.decorator';
import { McpConnectionService } from '#/user/mcpConnection/domain/mcpConnection.service';
import { CLIENT_KEY_PREFIX } from '#/user/mcpConnection/domain/mcpConnection.types';
import {
  SIGN_IN_HINT,
  markClientKeyRequest,
  type ISignInHint,
} from '#/user/mcpConnection/domain/clientKeyLimits';

/**
 * Verifies the `Authorization: Bearer <token>` header, decodes the JWT and
 * stores the payload on `req.user` so downstream code (controllers, RolesGuard)
 * can consume it. Throws 401 with a machine-readable `code`:
 * `TOKEN_MISSING`, `TOKEN_EXPIRED` (consoles renew and retry once) or
 * `TOKEN_INVALID` (consoles renew once, then end the session).
 *
 * No database work on an ordinary request, on purpose: agent service tokens
 * (no session) keep passing and a request costs nothing. What is asked is
 * whether the session was ended, and that is answered from the API's own
 * memory (RANCH-79): a sign-out, a new password, a disabled or deleted
 * account and a new role all end sessions, and a token of an ended session
 * is refused here from that moment, with `TOKEN_INVALID`, not when it runs
 * out. Why memory is enough, how long it remembers and what a restart does
 * are written in `#/user/session/domain/endedSessions.ts`.
 *
 * The one exception: when the sessions ended before this start could not be
 * read back, the memory is incomplete, and until the read succeeds in the
 * background a token that names a session is checked against that session's
 * row (`SessionService.wasEnded`), one read by id per request. A token with
 * no session is never looked up. When the row cannot be read either, the
 * answer is 503 `SESSION_CHECK_UNAVAILABLE`: nobody is let through on a
 * guess, and nobody is told their session ended when it may not have.
 *
 * Embed tokens (`typ: 'embed'`, minted for the browser widget through
 * `POST /auth/embed/token`) verify like any other JWT but are refused here
 * with `TOKEN_INVALID`, whatever roles they carry: a token rendered into a
 * customer page is read by every visitor of that page, so it must open the
 * chat and nothing else (CLEAN-175). The chat surface verifies tokens on its
 * own and keeps accepting them.
 *
 * Acting tokens (`typ: 'acting'`, minted by the hub for a tool call made on a
 * person's behalf, CLEAN-232) are refused the same way, here and by every
 * other verifier: they are read from a tool call's `_meta` only.
 *
 * A client key (`rmc_…`, RANCH-121) is what a person pastes into their own
 * MCP client. It is no JWT, so it is told apart by its prefix before anything
 * is verified: on a route marked `@AcceptsClientKey()`, which is the tool
 * server's endpoints and no other, it is read as the person it belongs to,
 * with the role the account has at this request and no session; on every
 * other route it is `TOKEN_INVALID`. A key that is unknown, past its end, or
 * of an account that is disabled or gone is `TOKEN_INVALID` too. This is the
 * one bearer that costs a database read, and only those requests pay it.
 *
 * Registered as the global APP_GUARD (app.module.ts). Routes tagged with
 * @Public() bypass this check entirely; publicRoutes.spec.ts pins that set.
 */
@Injectable()
export class JwtAuthGuard implements CanActivate {
  private readonly logger = new Logger(JwtAuthGuard.name);

  constructor(
    private jwt: JwtService,
    private reflector: Reflector,
    private sessions: SessionService,
    // Only to find the client key service, which lives in a slice that
    // depends on this one. Absent in a spec that builds the guard by hand:
    // a client key is then refused, like any bearer it cannot verify.
    private moduleRef?: ModuleRef,
  ) {}

  /**
   * A refusal on the tool server also says where a client may sign in
   * (RANCH-123): the `WWW-Authenticate` header a client of the tool
   * protocol reads on a 401. On every other route, and where browser
   * sign-in is not set up, the refusal is as it was.
   */
  canActivate(context: ExecutionContext): boolean | Promise<boolean> {
    try {
      const admitted = this.admit(context);
      return admitted instanceof Promise
        ? admitted.catch((refusal: unknown) => {
            this.sayWhereToSignIn(context);
            throw refusal;
          })
        : admitted;
    } catch (refusal) {
      this.sayWhereToSignIn(context);
      throw refusal;
    }
  }

  private sayWhereToSignIn(context: ExecutionContext): void {
    try {
      const toolServer = this.reflector.getAllAndOverride<boolean>(
        CLIENT_KEY_METADATA_KEY,
        [context.getHandler(), context.getClass()],
      );
      if (!toolServer) return;
      const hint = this.moduleRef
        ?.get<ISignInHint>(SIGN_IN_HINT, { strict: false })
        .challenge();
      if (hint) {
        context
          .switchToHttp()
          .getResponse<Response>()
          .setHeader('WWW-Authenticate', hint);
      }
    } catch {
      // A hint that cannot be given changes nothing about the refusal.
    }
  }

  private admit(context: ExecutionContext): boolean | Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(
      PUBLIC_METADATA_KEY,
      [context.getHandler(), context.getClass()],
    );
    if (isPublic) return true;

    const req = context
      .switchToHttp()
      .getRequest<Request & { user?: IAuthTokenPayload }>();
    const header = req.headers.authorization ?? '';
    const [scheme, token] = header.split(' ');
    if (scheme?.toLowerCase() !== 'bearer' || !token) {
      throw unauthorized(AuthErrorCodes.TokenMissing);
    }
    if (token.startsWith(CLIENT_KEY_PREFIX)) {
      return this.clientKey(context, req, token);
    }
    let payload: IAuthTokenPayload;
    try {
      payload = this.jwt.verify<IAuthTokenPayload>(token);
    } catch (err) {
      const code = classifyJwtError(err);
      // Never the token itself; the subject is enough to trace a report.
      this.logger.warn(
        `Rejected bearer (${code}) sub=${this.subjectOf(token) ?? '?'} ${req.method} ${req.url}`,
      );
      throw unauthorized(code);
    }
    if (isEmbedToken(payload)) {
      // Same status an anonymous caller gets, and nothing stored on the
      // request: an embed token proves a chat identity, not a platform one.
      this.logger.warn(
        `Rejected embed token outside chat sub=${payload.sub} ${req.method} ${req.url}`,
      );
      throw unauthorized(AuthErrorCodes.TokenInvalid);
    }
    if (isCallToken(payload)) {
      // An acting token names the person a tool call is made for, a
      // hand-over token the chain a colleague's question came through. Both
      // travel in the call's `_meta`, next to the agent's own bearer;
      // presented as the bearer they open nothing (CLEAN-232, CLEAN-236).
      this.logger.warn(
        `Rejected ${String(payload.typ)} token as a bearer sub=${payload.sub} ${req.method} ${req.url}`,
      );
      throw unauthorized(AuthErrorCodes.TokenInvalid);
    }
    if (isPurposeToken(payload)) {
      // A token issued for one job (a browser view, an extension, a file
      // link) is no sign-in (RANCH-8, FR-007). Untyped ones from before were
      // already refused by the role guard, having no role.
      this.logger.warn(
        `Rejected ${String(payload.typ)} token as a bearer ${req.method} ${req.url}`,
      );
      throw unauthorized(AuthErrorCodes.TokenInvalid);
    }
    const refuseEnded = () => {
      // The signature is good and the session is over. Nothing is stored on
      // the request, and the console is told to renew, which it cannot.
      this.logger.warn(
        `Rejected bearer of an ended session sub=${payload.sub} ${req.method} ${req.url}`,
      );
      return sessionEnded();
    };
    const sid = typeof payload.sid === 'string' ? payload.sid : '';
    if (sid && this.sessions.isEnded(sid)) throw refuseEnded();
    if (sid && !this.sessions.endedKnown) {
      // The memory is incomplete (see the class note): the session's own
      // row answers. Rejects with a 503 when that cannot be read either.
      return this.sessions.wasEnded(sid).then((ended) => {
        if (ended) throw refuseEnded();
        req.user = payload;
        return true;
      });
    }
    req.user = payload;
    return true;
  }

  /**
   * A person's client key (RANCH-121): accepted on a marked route as the
   * person it belongs to, refused everywhere else. The key itself is never
   * logged; neither is whose it was, since a key that fails names nobody.
   */
  private async clientKey(
    context: ExecutionContext,
    req: Request & { user?: IAuthTokenPayload },
    key: string,
  ): Promise<boolean> {
    const accepted = this.reflector.getAllAndOverride<boolean>(
      CLIENT_KEY_METADATA_KEY,
      [context.getHandler(), context.getClass()],
    );
    if (!accepted) {
      this.logger.warn(
        `Rejected a client key outside the tool server ${req.method} ${req.url}`,
      );
      throw unauthorized(AuthErrorCodes.TokenInvalid);
    }
    let connections: McpConnectionService | undefined;
    try {
      connections = this.moduleRef?.get(McpConnectionService, {
        strict: false,
      });
    } catch {
      connections = undefined;
    }
    const person = await connections?.personOf(key);
    if (!person) {
      this.logger.warn(
        `Rejected a client key (unknown, expired or of an account that is off) ${req.method} ${req.url}`,
      );
      throw unauthorized(AuthErrorCodes.TokenInvalid);
    }
    // The shape of a console token, without a session: the role is the
    // account's now, read by `personOf`.
    req.user = { sub: person.userId, email: '', roles: [person.role] };
    // And said to be so: a tool that issues a credential refuses a call
    // that arrived with a key (`clientKeyLimits.ts`).
    markClientKeyRequest(req);
    return true;
  }

  private subjectOf(token: string): string | undefined {
    try {
      const decoded = this.jwt.decode<{ sub?: string } | null>(token);
      return decoded?.sub;
    } catch {
      return undefined;
    }
  }
}
