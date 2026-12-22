import { ConflictException, Injectable } from '@nestjs/common';
import type { SessionSurface } from '#/user/session/domain/session.types';
import { PrismaService } from '#/setup/prisma/prisma.service';
import { UserMapper } from '#/user/user/data/user.mapper';
import { UserOriginTypes, UserRoleTypes } from '#/user/user/domain';
import { AuthService } from '#/user/auth/domain';
import type { IAuthSessionResult } from '#/user/auth/domain/auth.service';
import { hashPassword } from '#/user/auth/domain/passwordHash';

/**
 * The advisory lock every first-setup request takes (RANCH-79). One fixed
 * key: there is one "first Owner" per installation, whoever asks.
 */
const FIRST_SETUP_LOCK = 'setup:first-owner';

const ALREADY_INITIALIZED = 'System already initialized';

@Injectable()
export class InitService {
  constructor(
    private prisma: PrismaService,
    private userMapper: UserMapper,
    private auth: AuthService,
  ) {}

  async getStatus(): Promise<{ requiresInit: boolean }> {
    const ownerCount = await this.prisma.user.count({
      where: { role: UserRoleTypes.Owner },
    });
    return { requiresInit: ownerCount === 0 };
  }

  /**
   * Create the first Owner, once (RANCH-79, FR-039).
   *
   * "No Owner yet" and "create one" used to be two statements with the
   * password hash between them, so two requests arriving together both saw
   * an empty installation and both became its Owner. They are one
   * transaction now, behind a transaction-scoped advisory lock, the way the
   * access lists serialise their writers (`agentAccess.gateway.ts`): the
   * second request waits for the first to commit, counts one Owner and gets
   * the answer a late request always got.
   *
   * The first look, outside the lock, is the cheap answer for everything
   * that arrives after setup: no hash is computed and no transaction opened
   * for a route anybody can call. The hash is made before the lock is taken,
   * so the lock is held for two statements and not for the hashing.
   */
  async createOwner(
    name: string,
    email: string,
    password: string,
    surface: SessionSurface | null,
    userAgent?: string | null,
  ): Promise<IAuthSessionResult> {
    const { requiresInit } = await this.getStatus();
    if (!requiresInit) {
      throw new ConflictException(ALREADY_INITIALIZED);
    }

    const hashed = await hashPassword(password);
    const record = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${FIRST_SETUP_LOCK}))::text AS locked`;
      const owners = await tx.user.count({
        where: { role: UserRoleTypes.Owner },
      });
      if (owners > 0) throw new ConflictException(ALREADY_INITIALIZED);
      return tx.user.create({
        data: {
          name,
          email: email.toLowerCase(),
          password: hashed,
          role: UserRoleTypes.Owner,
          status: 'active',
          origin: UserOriginTypes.Setup,
        },
      });
    });

    // Same minter as login: session cookie + short access token (CLEAN-72).
    return this.auth.issueSession(
      this.userMapper.toEntity(record),
      surface,
      userAgent,
    );
  }
}
