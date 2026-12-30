import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { AgentAccessService } from '#/user/agentAccess/domain/agentAccess.service';
import { SIGNUP_ACCESS_SETTING } from '#/user/agentAccess/domain/signupAccess';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { PrismaService } from '#/setup/prisma/prisma.service';
import { ISettingGateway } from '#/setting/domain';
import { SessionService } from '#/user/session/domain/session.service';
import type { SessionSurface } from '#/user/session/domain/session.types';
import { isReservedClientId } from '#/bridle/domain/chatIdentity';
import { UserMapper } from '../../user/data/user.mapper';
import { IUserData, UserOriginTypes, UserRoleTypes } from '../../user/domain';
import {
  AuthErrorCodes,
  EMBED_MAX_TTL,
  IAuthResult,
  IAuthTokenPayload,
  unauthorized,
} from './auth.types';
import {
  hashPassword,
  passwordNeedsRehash,
  verifyPassword,
} from './passwordHash';

type DurationString = `${number}${'s' | 'm' | 'h' | 'd'}`;

/** Must match the `JwtModule` default in auth.module.ts / init.module.ts. */
const DEFAULT_JWT_EXPIRES_IN: DurationString = '15m';

const DURATION_MS: Record<string, number> = {
  s: 1_000,
  m: 60_000,
  h: 3_600_000,
  d: 86_400_000,
};

function durationToMs(value: string): number {
  const match = /^(\d+)([smhd])$/.exec(value);
  if (!match) {
    throw new BadRequestException(`Invalid duration: ${value}`);
  }
  return Number(match[1]) * DURATION_MS[match[2]];
}

/**
 * A console sign-in: the access token for the body plus the session secret
 * the controller turns into the httpOnly cookie. The secret is never part of
 * the DTO.
 */
export interface IAuthSessionResult extends IAuthResult {
  cookie: { value: string; maxAgeSeconds: number };
}

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  constructor(
    private prisma: PrismaService,
    private mapper: UserMapper,
    private jwt: JwtService,
    private settings: ISettingGateway,
    private sessions: SessionService,
    private config: ConfigService,
    // What a sign-up reaches is written with the account (RANCH-85). Required:
    // without it a sign-up would get no access list and reach every agent (RANCH-96).
    private access: AgentAccessService,
  ) {}

  async login(
    email: string,
    password: string,
    surface: SessionSurface | null,
    userAgent?: string | null,
  ): Promise<IAuthSessionResult> {
    const record = await this.prisma.user.findUnique({
      where: { email: email.toLowerCase() },
    });

    if (!record) throw new UnauthorizedException('Invalid credentials');

    const passwordMatch = await verifyPassword(password, record.password);
    if (!passwordMatch) throw new UnauthorizedException('Invalid credentials');

    if (record.status === 'disabled') {
      throw new UnauthorizedException('Account disabled');
    }

    // Invited accounts are activated by their first successful sign-in —
    // there is no separate accept-invite flow.
    let current = record;
    if (current.status === 'invited') {
      current = await this.prisma.user.update({
        where: { id: current.id },
        data: { status: 'active' },
      });
    }

    const stored = await this.upgradeStoredPassword(
      record.id,
      record.password,
      password,
    );

    // Bounded housekeeping instead of a scheduler (research R7).
    await this.sessions.pruneForUser(current.id).catch(() => 0);

    const issue = await this.sessions.create(current.id, surface, userAgent);
    await this.refuseIfChangedMeanwhile(current, stored, issue.sessionId);
    return this.sessionResult(this.mapper.toEntity(current), issue);
  }

  /**
   * A sign-in that raced a change of its own account (RANCH-79). A new
   * password, another role or a disabled account ends the sessions that
   * exist when the change is saved. This one was made from what was read
   * before the change and did not exist yet: nothing would end it, and its
   * token would carry the old role, or stand for the old password, for a
   * whole token life.
   *
   * So the account is read once more after the session exists. A change
   * saved before this read is seen here and the session is ended before
   * its token is handed out; a change saved after it finds the session
   * and ends it like any other. `stored` is the hash this sign-in left in
   * the row, its own rewrite included.
   */
  private async refuseIfChangedMeanwhile(
    read: { id: string; role: string },
    stored: string,
    sessionId: string,
  ): Promise<void> {
    const now = await this.prisma.user.findUnique({
      where: { id: read.id },
      select: { password: true, role: true, status: true },
    });
    if (
      now &&
      now.status !== 'disabled' &&
      now.role === read.role &&
      now.password === stored
    ) {
      return;
    }
    await this.sessions.end(sessionId);
    throw new UnauthorizedException('Invalid credentials');
  }

  /**
   * A password stored the older way is stored again in the current one by the
   * sign-in that has just checked it (RANCH-79): this is the only moment the
   * server holds the password, so it is the only moment the hash can be
   * remade. Called after the match and the disabled check, never before.
   *
   * The write names the hash that was checked, not only the account: if the
   * password was changed while this sign-in was in flight, the new one stays.
   * And it is housekeeping: when it fails the person is signed in all the
   * same and the next sign-in tries again.
   *
   * Answers with the hash the row holds as far as this sign-in knows: the
   * new one when it wrote it, the one it checked otherwise.
   */
  private async upgradeStoredPassword(
    userId: string,
    stored: string,
    plain: string,
  ): Promise<string> {
    if (!passwordNeedsRehash(stored)) return stored;
    try {
      const next = await hashPassword(plain);
      const written = await this.prisma.user.updateMany({
        where: { id: userId, password: stored },
        data: { password: next },
      });
      return written.count === 1 ? next : stored;
    } catch (err) {
      // The kind of error only: a database error can quote the query it
      // refused, and this query carries two hashes.
      const kind = err instanceof Error ? err.name : typeof err;
      this.logger.warn(
        `The stored password of ${userId} was not rewritten in the current form (${kind}); the next sign-in tries again`,
      );
      return stored;
    }
  }

  async register(
    name: string | undefined,
    email: string,
    password: string,
    surface: SessionSurface | null,
    userAgent?: string | null,
  ): Promise<IAuthSessionResult> {
    const enabled = await this.isRegistrationEnabled();
    if (!enabled) {
      throw new ForbiddenException('Registration is disabled');
    }

    const normalizedEmail = email.toLowerCase();
    const existing = await this.prisma.user.findUnique({
      where: { email: normalizedEmail },
    });
    if (existing) {
      throw new ConflictException('Email already registered');
    }

    const hashed = await hashPassword(password);
    // Read before the transaction, written inside it: the account never
    // exists, not even between two statements, without what it reaches.
    const signupAccess = await this.settings.findByKey(
      SIGNUP_ACCESS_SETTING.group,
      SIGNUP_ACCESS_SETTING.name,
    );
    const created = await this.prisma.$transaction(async (tx) => {
      const user = await tx.user.create({
        data: {
          ...this.mapper.toCreate({
            // The console asks for the name after signing up (RANCH-156).
            name: name ?? normalizedEmail.split('@')[0],
            email: normalizedEmail,
            password: hashed,
            role: UserRoleTypes.User,
          }),
          status: 'active',
          // Signed up by themselves (RANCH-86): no creator.
          origin: UserOriginTypes.Self,
        },
      });
      await this.access.seedSignup(tx, user.id, signupAccess?.value);
      return user;
    });

    return this.issueSession(this.mapper.toEntity(created), surface, userAgent);
  }

  async me(userId: string): Promise<IUserData> {
    const record = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!record) throw new NotFoundException('User not found');
    if (record.status === 'disabled') {
      throw new UnauthorizedException('Account disabled');
    }
    return this.mapper.toEntity(record);
  }

  /** A person's own name, for themselves; a gone or disabled account is refused as in `me`. */
  async rename(userId: string, name: string): Promise<IUserData> {
    await this.me(userId);
    const record = await this.prisma.user.update({
      where: { id: userId },
      data: { name },
    });
    return this.mapper.toEntity(record);
  }

  /**
   * Renew the access token from the session cookie alone — works whether or
   * not the previous access token has expired. Slides the session's
   * inactivity window; keeps the same secret (no rotation, research §3.2).
   * `surface` is the console renewing: only its own sign-in is renewed.
   */
  async refresh(
    secret: string,
    surface: SessionSurface,
  ): Promise<IAuthSessionResult> {
    const { session, cookieMaxAgeSeconds } = await this.sessions.refresh(
      secret,
      surface,
    );

    const record = await this.prisma.user.findUnique({
      where: { id: session.userId },
    });
    if (!record || record.status === 'disabled') {
      throw unauthorized(AuthErrorCodes.SessionInvalid);
    }

    const user = this.mapper.toEntity(record);
    return {
      accessToken: await this.sign(user, session.id),
      expiresIn: this.jwtExpiresInSeconds(),
      user,
      cookie: { value: secret, maxAgeSeconds: cookieMaxAgeSeconds },
    };
  }

  /** Revoke the session behind the cookie. False when nothing live matched. */
  async logout(secret: string, surface: SessionSurface): Promise<boolean> {
    return this.sessions.revoke(secret, surface);
  }

  /**
   * The single console-token minter: creates the server-side session and
   * signs an access token bound to it. Used by login, register and the
   * first-run owner bootstrap. `surface` is the console the sign-in is
   * made in, and the only one that can renew it (CLEAN-236). Null when no
   * console is signing in: the caller then gets the access token and no
   * cookie, which is what a script that logs in for a token always wanted.
   */
  async issueSession(
    user: IUserData,
    surface: SessionSurface | null,
    userAgent?: string | null,
  ): Promise<IAuthSessionResult> {
    return this.sessionResult(
      user,
      await this.sessions.create(user.id, surface, userAgent),
    );
  }

  private async sessionResult(
    user: IUserData,
    issue: Awaited<ReturnType<SessionService['create']>>,
  ): Promise<IAuthSessionResult> {
    return {
      accessToken: await this.sign(user, issue.sessionId),
      expiresIn: this.jwtExpiresInSeconds(),
      user,
      cookie: { value: issue.secret, maxAgeSeconds: issue.cookieMaxAgeSeconds },
    };
  }

  /** Configured access-token lifetime in seconds (what `AuthDto.expiresIn` reports). */
  jwtExpiresInSeconds(): number {
    const raw =
      this.config.get<string>('JWT_EXPIRES_IN') ?? DEFAULT_JWT_EXPIRES_IN;
    try {
      return Math.round(durationToMs(raw) / 1000);
    } catch {
      return Math.round(durationToMs(DEFAULT_JWT_EXPIRES_IN) / 1000);
    }
  }

  private sign(user: IUserData, sessionId: string): Promise<string> {
    const payload: IAuthTokenPayload = {
      sub: user.id,
      email: user.email,
      roles: [user.role],
      sid: sessionId,
    };
    return this.jwt.signAsync(payload);
  }

  /**
   * The token an agent's pod is deployed with. It says which agent it is
   * and carries the role Agent, which opens the self-scoped route
   * (`/agents/:id/mcps`) and the MCP endpoints, for the Ranch assistant as
   * for any other agent.
   *
   * The assistant's token used to carry Owner, for a year: demoted,
   * replaced or deleted, the agent kept that standing as long as the token
   * verified (RANCH-79). What an agent may do at the tools is read from its
   * row on every call (`#/mcp/tooling`), so the token has nothing to say
   * about it, and this takes no flag that could. A token issued before this
   * still says Owner; nothing reads it.
   */
  async issueAgentServiceToken(agentId: string): Promise<string> {
    const payload: IAuthTokenPayload = {
      sub: `agent:${agentId}`,
      email: `agent-${agentId}@ranch.local`,
      roles: [UserRoleTypes.Agent],
    };
    return this.jwt.signAsync(payload, { expiresIn: '365d' });
  }

  /**
   * Mint a short-lived browser embed JWT for the bridle widget. Strips
   * `Owner` and `Admin` roles from what was requested — an embed:mint API
   * key cannot escalate a visitor to platform admin even if the caller
   * passes those roles in the body. Keys carrying the `embed:mint-admin`
   * scope set `allowAdminRoles` at the controller: the roles are then kept
   * verbatim.
   *
   * No token minted here lives longer than `EMBED_MAX_TTL`, where the reason
   * is written (RANCH-79). A plain token that asks for more is signed for
   * the limit, and `expiresAt` in the answer says what it got: an
   * integration that asked for a year keeps working and mints again sooner.
   * A token that carries Owner or Admin and asks for more is refused, as
   * before: nobody should find out from an expiry that an administrator's
   * token is shorter than they thought.
   *
   * Every token minted here carries `typ: 'embed'`. It is a chat-only
   * credential: `JwtAuthGuard` and `A2aCardGuard` refuse it, the bridle
   * controller, `BridleChatAuthGuard` and the `/ws/client` handshake accept
   * it (CLEAN-175). Roles still decide the chat identity, so an admin embed
   * token lands in the `admin` conversation and nowhere else.
   */
  async mintEmbedToken(claims: {
    sub: string;
    email?: string;
    roles?: UserRoleTypes[];
    expiresIn?: string;
    allowAdminRoles?: boolean;
  }): Promise<{ token: string; expiresAt: Date }> {
    const roles = claims.allowAdminRoles
      ? (claims.roles ?? [])
      : (claims.roles ?? []).filter(
          (r) => r !== UserRoleTypes.Owner && r !== UserRoleTypes.Admin,
        );
    const isAdminToken = roles.some(
      (r) => r === UserRoleTypes.Owner || r === UserRoleTypes.Admin,
    );
    const asked = (claims.expiresIn ?? '15m') as DurationString;
    const overLimit = durationToMs(asked) > durationToMs(EMBED_MAX_TTL);
    if (isAdminToken && overLimit) {
      throw new BadRequestException(
        `expiresIn exceeds the ${EMBED_MAX_TTL} maximum for admin embed tokens`,
      );
    }
    const expiresIn: DurationString = overLimit ? EMBED_MAX_TTL : asked;
    // A client id the hub keeps for itself, or one an agent runtime reads as
    // its own turn (CLEAN-232). The DTO refuses these first; a caller that
    // skips the DTO gets the same answer.
    if (isReservedClientId(claims.sub)) {
      throw new BadRequestException('sub must not be a reserved client id');
    }
    // Console users chat on a channel named by their user id, and the channel
    // owner is whoever presents a token with that sub (requireChannelAccess).
    // A minted sub equal to a user id would hand that user's transcript to the
    // embed visitor, so the shape check in the DTO is not enough here.
    const collides = await this.prisma.user.findUnique({
      where: { id: claims.sub },
      select: { id: true },
    });
    if (collides) {
      throw new BadRequestException('sub must not be an existing user id');
    }
    const payload: IAuthTokenPayload = {
      sub: claims.sub,
      email: claims.email ?? '',
      roles,
      typ: 'embed',
    };
    const token = await this.jwt.signAsync(payload, { expiresIn });
    const decoded = this.jwt.decode(token);
    const expiresAt = new Date((decoded?.exp ?? 0) * 1000);
    return { token, expiresAt };
  }

  private async isRegistrationEnabled(): Promise<boolean> {
    const setting = await this.settings.findByKey(
      'auth',
      'registration_enabled',
    );
    if (!setting) return false;
    const value = setting.value;
    return value === true || value === 'true';
  }
}
