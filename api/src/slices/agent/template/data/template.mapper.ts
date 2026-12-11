import { Injectable } from '@nestjs/common';
import { Template, Prisma } from '@prisma/client';
import {
  ITemplateData,
  ICreateTemplateData,
  isTemplateAudience,
} from '../domain';

type TemplateWithRelations = Template & {
  skills?: { id: string }[];
  mcpServers?: { id: string }[];
};

@Injectable()
export class TemplateMapper {
  toEntity(record: TemplateWithRelations): ITemplateData {
    return {
      id: record.id,
      name: record.name,
      description: record.description,
      image: record.image,
      defaultConfig: record.defaultConfig as unknown as Record<string, unknown>,
      defaultResources:
        record.defaultResources as unknown as ITemplateData['defaultResources'],
      paddockConfig:
        (record.paddockConfig as unknown as Record<string, unknown>) ?? {},
      defaultKnowledgeIds: record.defaultKnowledgeIds,
      sourceUrl: record.sourceUrl,
      sourceType: record.sourceType,
      manifestJson:
        (record.manifestJson as unknown as Record<string, unknown> | null) ??
        null,
      version: record.version,
      skillIds: (record.skills ?? []).map((s) => s.id),
      mcpServerIds: (record.mcpServers ?? []).map((m) => m.id),
      // Anything but an array of names reads as "every tool" (CLEAN-209).
      toolAllowlist: Array.isArray(record.toolAllowlist)
        ? (record.toolAllowlist as unknown[]).filter(
            (n): n is string => typeof n === 'string',
          )
        : null,
      createdById: record.createdById ?? null,
      // An unknown value reads as the narrowest audience, never a wider one.
      audience: isTemplateAudience(record.audience)
        ? record.audience
        : 'private',
      llmCredentialId: record.llmCredentialId ?? null,
      createdAt: record.createdAt,
      updatedAt: record.updatedAt,
    };
  }

  toCreate(data: ICreateTemplateData) {
    return {
      id: `template-${crypto.randomUUID()}`,
      name: data.name,
      description: data.description,
      image: data.image,
      defaultConfig: (data.defaultConfig ??
        {}) as unknown as Prisma.InputJsonValue,
      // Mirrored from template.prisma @default and templateInstall.service
      // DEFAULT_RESOURCES — keep all three in sync. browser_play's headless
      // Chromium needs >512Mi to even boot.
      defaultResources: (data.defaultResources ?? {
        cpu: '2000m',
        memory: '2Gi',
      }) as unknown as Prisma.InputJsonValue,
      defaultKnowledgeIds: data.defaultKnowledgeIds ?? [],
      ...(data.paddockConfig !== undefined && {
        paddockConfig: data.paddockConfig as unknown as Prisma.InputJsonValue,
      }),
      ...(data.sourceUrl !== undefined && { sourceUrl: data.sourceUrl }),
      ...(data.sourceType !== undefined && { sourceType: data.sourceType }),
      ...(data.manifestJson !== undefined && {
        manifestJson: data.manifestJson as unknown as Prisma.InputJsonValue,
      }),
      ...(data.version !== undefined && { version: data.version }),
      createdById: data.createdById ?? null,
      audience: data.audience ?? 'private',
      llmCredentialId: data.llmCredentialId ?? null,
    };
  }
}
