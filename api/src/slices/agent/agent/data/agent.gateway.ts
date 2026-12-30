import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '#/setup/prisma/prisma.service';
import { IAgentGateway, adminSinceNow } from '../domain/agent.gateway';
import {
  IAgentData,
  ICreateAgentData,
  IUpdateAgentData,
  AgentStatusTypes,
  LaunchContextTypes,
} from '../domain/agent.types';
import { AgentStatusChanges } from '../domain/agentStatusChanges';
import { featuredAfter } from '../domain/featuredAgent';
import { AgentMapper } from './agent.mapper';
import { AgentAccessService } from '#/user/agentAccess/domain/agentAccess.service';

@Injectable()
export class AgentGateway extends IAgentGateway {
  constructor(
    private prisma: PrismaService,
    private mapper: AgentMapper,
    private statusChanges: AgentStatusChanges,
    private access: AgentAccessService,
  ) {
    super();
  }

  async findAll(): Promise<IAgentData[]> {
    const records = await this.prisma.agent.findMany({
      orderBy: { createdAt: 'desc' },
    });
    return records.map((r) => this.mapper.toEntity(r));
  }

  async findPublic(): Promise<IAgentData[]> {
    const records = await this.prisma.agent.findMany({
      where: { isPublic: true },
      orderBy: { createdAt: 'desc' },
    });
    return records.map((r) => this.mapper.toEntity(r));
  }

  async findAdmin(): Promise<IAgentData | null> {
    const record = await this.prisma.agent.findFirst({
      where: { isAdmin: true },
    });
    return record ? this.mapper.toEntity(record) : null;
  }

  async findById(id: string): Promise<IAgentData | null> {
    const record = await this.prisma.agent.findUnique({ where: { id } });
    return record ? this.mapper.toEntity(record) : null;
  }

  async findByTemplateId(templateId: string): Promise<IAgentData[]> {
    const records = await this.prisma.agent.findMany({ where: { templateId } });
    return records.map((r) => this.mapper.toEntity(r));
  }

  async countOwnedBy(userId: string): Promise<number> {
    if (!userId) return 0;
    return this.prisma.agent.count({ where: { createdById: userId } });
  }

  async hasCreatedBy(userId: string): Promise<boolean> {
    if (!userId) return false;
    const record = await this.prisma.agent.findFirst({
      where: { createdById: userId },
      select: { id: true },
    });
    return record !== null;
  }

  async create(data: ICreateAgentData): Promise<IAgentData> {
    // One transaction for the agent and its creator's allowed entry
    // (CLEAN-231): a limited account that creates an agent keeps working
    // with it, and the agent never exists without that entry.
    const record = await this.prisma.$transaction(async (tx) => {
      const created = await tx.agent.create({
        data: this.mapper.toCreate(data),
      });
      if (data.createdById) {
        await this.access.allowCreated(tx, data.createdById, created.id);
      }
      return created;
    });
    return this.mapper.toEntity(record);
  }

  async update(id: string, data: IUpdateAgentData): Promise<IAgentData> {
    // The landing shows one agent (RANCH-53): featuring this one takes the
    // flag off the other in the same transaction, so the partial unique index
    // never sees two, and an agent made private is never left featured.
    const featured = featuredAfter(data);
    const write = this.prisma.agent.update({
      where: { id },
      data: {
        ...(data.name && { name: data.name }),
        ...(data.llmCredentialId !== undefined && {
          llmCredentialId: data.llmCredentialId,
        }),
        ...(data.config && {
          config: data.config as unknown as Prisma.InputJsonValue,
        }),
        ...(data.resources && {
          resources: data.resources as unknown as Prisma.InputJsonValue,
        }),
        ...(data.isPublic !== undefined && { isPublic: data.isPublic }),
        ...(featured !== undefined && { isFeatured: featured }),
        ...(data.allowedOrigins !== undefined && {
          allowedOrigins: data.allowedOrigins,
        }),
        ...(data.knowledgeIds !== undefined && {
          knowledgeIds: data.knowledgeIds,
        }),
        ...(data.debugEnabled !== undefined && {
          debugEnabled: data.debugEnabled,
        }),
      },
    });
    const record =
      featured === true
        ? (
            await this.prisma.$transaction([
              this.prisma.agent.updateMany({
                where: { isFeatured: true, NOT: { id } },
                data: { isFeatured: false },
              }),
              write,
            ])
          )[1]
        : await write;
    return this.mapper.toEntity(record);
  }

  async updateStatus(
    id: string,
    status: AgentStatusTypes,
    workflowId?: string | null,
    statusReason?: string,
  ): Promise<IAgentData> {
    // statusReason lives and dies with 'failed'/'unreachable': every
    // transition to any other status clears it, so a reason can never
    // outlive the condition it describes.
    const reason =
      status === 'failed' || status === 'unreachable'
        ? (statusReason ?? null)
        : null;
    const data = {
      status,
      statusReason: reason,
      // `undefined` leaves the column untouched; `null` clears it (used when
      // stopping an agent so the now-cancelled workflow id isn't kept around).
      ...(workflowId !== undefined && { workflowId }),
    };

    // A real transition is the row moving to a status it did not have. The
    // condition lives in the WHERE, so the database decides it: two replicas
    // writing 'failed' for the same pod event both run this, and one of them
    // matches no row. Only the one that moved the row announces the change
    // (CLEAN-139) — reading the status first and comparing would let both.
    const moved = await this.prisma.agent.updateMany({
      where: { id, NOT: { status } },
      data,
    });
    if (moved.count === 0) {
      // Same status (or no such agent, which throws here as it always did):
      // the reason and the workflow id are still written, nothing is announced.
      const record = await this.prisma.agent.update({ where: { id }, data });
      return this.mapper.toEntity(record);
    }
    this.statusChanges.emit({ agentId: id, status, reason, at: new Date() });
    const record = await this.prisma.agent.findUniqueOrThrow({ where: { id } });
    return this.mapper.toEntity(record);
  }

  async setStatusReason(id: string, reason: string): Promise<void> {
    await this.prisma.agent.update({
      where: { id },
      data: { statusReason: reason },
    });
  }

  async markDeployStarted(
    id: string,
    launchContext: LaunchContextTypes,
  ): Promise<IAgentData> {
    const record = await this.prisma.agent.update({
      where: { id },
      data: {
        status: 'deploying',
        statusReason: null,
        lastDeployStartedAt: new Date(),
        lastLaunchContext: launchContext,
      },
    });
    return this.mapper.toEntity(record);
  }

  async setFirstDeployedAt(id: string): Promise<void> {
    // Conditional updateMany keeps set-once semantics without a read-modify-
    // write race: only the very first deploy finds firstDeployedAt IS NULL.
    await this.prisma.agent.updateMany({
      where: { id, firstDeployedAt: null },
      data: { firstDeployedAt: new Date() },
    });
  }

  async setLastPullAt(id: string, at?: Date): Promise<void> {
    // updateMany: no-throw when the agent row vanished mid-event.
    await this.prisma.agent.updateMany({
      where: { id },
      data: { lastPullAt: at ?? new Date() },
    });
  }

  async setLastSyncAt(id: string): Promise<void> {
    await this.prisma.agent.updateMany({
      where: { id },
      data: { lastSyncAt: new Date() },
    });
  }

  async setRuntimeCapabilities(id: string, names: string[]): Promise<void> {
    // updateMany, as above: the agent may be deleted while its socket connects.
    await this.prisma.agent.updateMany({
      where: { id },
      data: { runtimeCapabilities: names },
    });
  }

  async setWorkflowId(
    id: string,
    workflowId: string | null,
  ): Promise<IAgentData> {
    const record = await this.prisma.agent.update({
      where: { id },
      data: { workflowId },
    });
    return this.mapper.toEntity(record);
  }

  async setAdmin(
    id: string,
    enabled: boolean,
    since: Date | null = adminSinceNow(),
  ): Promise<IAgentData> {
    if (!enabled) {
      const record = await this.prisma.agent.update({
        where: { id },
        data: { isAdmin: false, adminSince: null },
      });
      return this.mapper.toEntity(record);
    }
    // Single-admin invariant — clear the flag from any other agent first.
    const [, record] = await this.prisma.$transaction([
      this.prisma.agent.updateMany({
        where: { isAdmin: true, NOT: { id } },
        data: { isAdmin: false, adminSince: null },
      }),
      this.prisma.agent.update({
        where: { id },
        data: { isAdmin: true, adminSince: since },
      }),
    ]);
    return this.mapper.toEntity(record);
  }

  async delete(id: string): Promise<void> {
    await this.prisma.agent.delete({ where: { id } });
    this.statusChanges.emit({
      agentId: id,
      status: 'deleted',
      reason: null,
      at: new Date(),
    });
  }
}
