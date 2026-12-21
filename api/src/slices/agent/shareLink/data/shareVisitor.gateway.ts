import { Injectable } from '@nestjs/common';
import type { ShareVisitor } from '@prisma/client';
import { PrismaService } from '#/setup/prisma/prisma.service';
import {
  ICreateShareVisitorInput,
  IShareVisitorData,
  IShareVisitorGateway,
} from '../domain';

/** The one row of `ShareVisitorCutover`. */
const CUTOVER_ID = 1;

@Injectable()
export class ShareVisitorGateway extends IShareVisitorGateway {
  constructor(private prisma: PrismaService) {
    super();
  }

  async findByProofHash(proofHash: string): Promise<IShareVisitorData | null> {
    const record = await this.prisma.shareVisitor.findUnique({
      where: { proofHash },
    });
    return record ? toEntity(record) : null;
  }

  async findByChannel(
    linkId: string,
    channel: string,
  ): Promise<IShareVisitorData | null> {
    const record = await this.prisma.shareVisitor.findUnique({
      where: { linkId_channel: { linkId, channel } },
    });
    return record ? toEntity(record) : null;
  }

  // Both unique rules turn a race into a P2002 the service reads: the same
  // proof twice, or a second holder for one conversation.
  async create({
    linkId,
    proofHash,
    channel,
    legacy,
  }: ICreateShareVisitorInput): Promise<IShareVisitorData> {
    const record = await this.prisma.shareVisitor.create({
      data: { linkId, proofHash, channel, legacy },
    });
    return toEntity(record);
  }

  // One UPDATE: the old hash stops matching in the statement the new one
  // starts in.
  async rekey(id: string, proofHash: string): Promise<IShareVisitorData> {
    const record = await this.prisma.shareVisitor.update({
      where: { id },
      data: { proofHash, lastSeenAt: new Date() },
    });
    return toEntity(record);
  }

  // One UPDATE, and the rule of one holder per conversation decides a race:
  // the loser gets P2002.
  async claim(id: string, channel: string): Promise<IShareVisitorData> {
    const record = await this.prisma.shareVisitor.update({
      where: { id },
      data: { channel, legacy: true, lastSeenAt: new Date() },
    });
    return toEntity(record);
  }

  // `updateMany`, so a row that went with its agent in the meantime is
  // nothing to report.
  async touch(id: string, at: Date): Promise<void> {
    await this.prisma.shareVisitor.updateMany({
      where: { id },
      data: { lastSeenAt: at },
    });
  }

  // The migration wrote the row. Where the schema was pushed without
  // migrations (a first install from the scripts) there is none: it is
  // written now, and such an installation has no conversation from before
  // the change to count days for.
  async prune(before: Date): Promise<number> {
    const { count } = await this.prisma.shareVisitor.deleteMany({
      where: { lastSeenAt: { lt: before } },
    });
    return count;
  }

  async proofsSince(): Promise<Date> {
    const row = await this.prisma.shareVisitorCutover.upsert({
      where: { id: CUTOVER_ID },
      create: { id: CUTOVER_ID },
      update: {},
    });
    return row.startedAt;
  }
}

// Prisma record → domain entity. The hash stays on this side: nothing above
// the data layer has a use for it. Dates cross as ISO strings, as the link's
// do.
function toEntity(record: ShareVisitor): IShareVisitorData {
  return {
    id: record.id,
    linkId: record.linkId,
    channel: record.channel,
    legacy: record.legacy,
    createdAt: record.createdAt.toISOString(),
    lastSeenAt: record.lastSeenAt.toISOString(),
  };
}
