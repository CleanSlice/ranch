import { Injectable } from '@nestjs/common';
import { PrismaService } from '#/setup/prisma/prisma.service';
import {
  IEndedSession,
  IPruneSessionsBefore,
  ISessionGateway,
} from '../domain/session.gateway';
import { ICreateSessionData, ISessionData } from '../domain/session.types';
import { SessionMapper } from './session.mapper';

@Injectable()
export class SessionGateway extends ISessionGateway {
  constructor(
    private prisma: PrismaService,
    private mapper: SessionMapper,
  ) {
    super();
  }

  async create(data: ICreateSessionData): Promise<ISessionData> {
    const record = await this.prisma.session.create({
      data: this.mapper.toCreate(data),
    });
    return this.mapper.toEntity(record);
  }

  async findByHash(secretHash: string): Promise<ISessionData | null> {
    const record = await this.prisma.session.findUnique({
      where: { secretHash },
    });
    return record ? this.mapper.toEntity(record) : null;
  }

  async findById(id: string): Promise<ISessionData | null> {
    const record = await this.prisma.session.findUnique({ where: { id } });
    return record ? this.mapper.toEntity(record) : null;
  }

  async touch(id: string, expiresAt: Date): Promise<ISessionData> {
    const record = await this.prisma.session.update({
      where: { id },
      data: { expiresAt, lastSeenAt: new Date() },
    });
    return this.mapper.toEntity(record);
  }

  async revoke(id: string): Promise<void> {
    await this.prisma.session.updateMany({
      where: { id, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

  async revokeAllForUser(
    userId: string,
    exceptSessionId?: string,
  ): Promise<string[]> {
    // `UPDATE … RETURNING`: the rows are ended and named in one statement,
    // so a session opened between a read and a write cannot slip through
    // unnamed. `revokedAt: null` keeps the time of one already ended.
    const ended = await this.prisma.session.updateManyAndReturn({
      where: {
        userId,
        revokedAt: null,
        ...(exceptSessionId ? { id: { not: exceptSessionId } } : {}),
      },
      data: { revokedAt: new Date() },
      select: { id: true },
    });
    return ended.map((row) => row.id);
  }

  async findRevokedSince(since: Date): Promise<IEndedSession[]> {
    const rows = await this.prisma.session.findMany({
      where: { revokedAt: { gte: since } },
      select: { id: true, revokedAt: true },
    });
    return rows.flatMap((row) =>
      row.revokedAt ? [{ id: row.id, endedAt: row.revokedAt }] : [],
    );
  }

  async pruneForUser(
    userId: string,
    before: IPruneSessionsBefore,
  ): Promise<number> {
    const result = await this.prisma.session.deleteMany({
      where: {
        userId,
        // A row that says a session was ended is kept for its retention
        // even past the session's own end (RANCH-79): an access token of
        // that session can outlive the end, and after a restart this row
        // is all that says the token is refused.
        OR: [
          {
            absoluteExpiresAt: { lt: before.absoluteBefore },
            revokedAt: null,
          },
          { revokedAt: { lt: before.revokedBefore } },
        ],
      },
    });
    return result.count;
  }
}
