import { Injectable } from '@nestjs/common';
import { PrismaService } from '#/setup/prisma/prisma.service';
import { RANCHER_TEMPLATE_ID } from '#/rancher/domain/rancher.types';
import { ITemplateAccessGateway } from '../domain/templateAccess.gateway';
import type { ITemplateAccessState } from '../domain/templateAccess.types';
import {
  isTemplateEntryList,
  type ITemplateEntry,
} from '../domain/templateOffer';

@Injectable()
export class TemplateAccessGateway extends ITemplateAccessGateway {
  constructor(private readonly prisma: PrismaService) {
    super();
  }

  async load(userId: string): Promise<ITemplateAccessState> {
    const [header, rows] = await Promise.all([
      this.prisma.userTemplateAccess.findUnique({ where: { userId } }),
      this.prisma.userTemplateEntry.findMany({ where: { userId } }),
    ]);
    return {
      updatedAt: header?.updatedAt ?? null,
      // A list value nobody wrote is not an exception.
      entries: rows.flatMap((r) =>
        isTemplateEntryList(r.list)
          ? [{ templateId: r.templateId, list: r.list }]
          : [],
      ),
    };
  }

  async save(
    userId: string,
    entries: ITemplateEntry[],
    updatedById: string | null,
  ): Promise<ITemplateAccessState> {
    await this.prisma.$transaction(async (tx) => {
      await tx.userTemplateEntry.deleteMany({ where: { userId } });
      if (entries.length) {
        await tx.userTemplateEntry.createMany({
          data: entries.map((e) => ({
            userId,
            templateId: e.templateId,
            list: e.list,
          })),
        });
      }
      await tx.userTemplateAccess.upsert({
        where: { userId },
        create: { userId, updatedById },
        update: { updatedById },
      });
    });
    return this.load(userId);
  }

  async countsByUser(): Promise<
    Map<string, { added: number; removed: number }>
  > {
    const rows = await this.prisma.userTemplateEntry.groupBy({
      by: ['userId', 'list'],
      // Nobody's profile shows an exception about it (RANCH-117).
      where: { templateId: { not: RANCHER_TEMPLATE_ID } },
      _count: { _all: true },
    });
    const out = new Map<string, { added: number; removed: number }>();
    for (const r of rows) {
      const c = out.get(r.userId) ?? { added: 0, removed: 0 };
      if (r.list === 'added') c.added += r._count._all;
      if (r.list === 'removed') c.removed += r._count._all;
      out.set(r.userId, c);
    }
    return out;
  }

  async removeUser(userId: string): Promise<void> {
    await this.prisma.$transaction([
      this.prisma.userTemplateEntry.deleteMany({ where: { userId } }),
      this.prisma.userTemplateAccess.deleteMany({ where: { userId } }),
    ]);
  }
}
