import { Injectable } from '@nestjs/common';
import { Agent, Prisma } from '@prisma/client';
import { IAgentData, ICreateAgentData } from '../domain';

@Injectable()
export class AgentMapper {
  toEntity(record: Agent): IAgentData {
    return {
      id: record.id,
      name: record.name,
      templateId: record.templateId,
      llmCredentialId: record.llmCredentialId,
      status: record.status as IAgentData['status'],
      statusReason: record.statusReason,
      workflowId: record.workflowId,
      firstDeployedAt: record.firstDeployedAt,
      lastDeployStartedAt: record.lastDeployStartedAt,
      launchContext: record.lastLaunchContext as IAgentData['launchContext'],
      lastPullAt: record.lastPullAt,
      lastSyncAt: record.lastSyncAt,
      config: record.config as unknown as Record<string, unknown>,
      resources: record.resources as unknown as IAgentData['resources'],
      debugEnabled: record.debugEnabled,
      isPublic: record.isPublic,
      isFeatured: record.isFeatured,
      allowedOrigins: record.allowedOrigins,
      knowledgeIds: record.knowledgeIds,
      isAdmin: record.isAdmin,
      adminSince: record.adminSince,
      // Personal since CLEAN-231: filled in per caller by the agent routes.
      pinned: false,
      createdById: record.createdById,
      runtimeCapabilities: record.runtimeCapabilities,
      createdAt: record.createdAt,
      updatedAt: record.updatedAt,
    };
  }

  toCreate(data: ICreateAgentData) {
    return {
      id: `agent-${crypto.randomUUID()}`,
      name: data.name,
      templateId: data.templateId,
      llmCredentialId: data.llmCredentialId ?? null,
      status: 'pending',
      config: (data.config ?? {}) as unknown as Prisma.InputJsonValue,
      // 2Gi default — agents routinely launch Chromium via browser_play,
      // and Chromium alone needs ~300-500MB. 512Mi OOM-kills any agent
      // that touches a browser. Override per-agent in the admin UI if a
      // lighter footprint is genuinely enough.
      resources: (data.resources ?? {
        cpu: '1000m',
        memory: '2Gi',
      }) as unknown as Prisma.InputJsonValue,
      isPublic: data.isPublic ?? false,
      allowedOrigins: data.allowedOrigins ?? [],
      knowledgeIds: data.knowledgeIds ?? [],
      createdById: data.createdById ?? null,
    };
  }
}
