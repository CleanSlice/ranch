import { Injectable } from '@nestjs/common';
import { Template, Prisma } from '@prisma/client';
import {
  ITemplateData,
  ICreateTemplateData,
  isTemplateAudience,
  isTemplateUseCase,
} from '../domain';
import { manifestAsRead, sourceUrlAsRead } from '../domain/manifestAsRead';

type TemplateWithRelations = Template & {
  skills?: { id: string }[];
  mcpServers?: { id: string }[];
};

@Injectable()
export class TemplateMapper {
  /**
   * A manifest column in its read form: null stays null, anything else
   * passes `manifestAsRead`, which changes nothing in a manifest that is
   * already in that form.
   */
  manifestAsStored(manifest: unknown): Record<string, unknown> | null {
    if (manifest === null || manifest === undefined) return null;
    return manifestAsRead(manifest);
  }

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
      exampleQuestions: record.exampleQuestions,
      useCase: isTemplateUseCase(record.useCase) ? record.useCase : null,
      longDescription: record.longDescription,
      needs: record.needs,
      // Every answer about a template is built from this entity, by every
      // route and tool, so this is where a credential stops (RANCH-79,
      // write-only since CLEAN-275): the manifest in its read form and the
      // address without what it was cloned with, whenever the row was
      // stored and whatever it holds.
      sourceUrl: sourceUrlAsRead(record.sourceUrl),
      sourceType: record.sourceType,
      manifestJson: this.manifestAsStored(record.manifestJson),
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
      exampleQuestions: data.exampleQuestions ?? [],
      useCase: data.useCase ?? null,
      longDescription: data.longDescription ?? '',
      needs: data.needs ?? [],
      ...(data.paddockConfig !== undefined && {
        paddockConfig: data.paddockConfig as unknown as Prisma.InputJsonValue,
      }),
      // Kept as they are read: a row never stores what a read withholds.
      ...(data.sourceUrl !== undefined && {
        sourceUrl: sourceUrlAsRead(data.sourceUrl),
      }),
      ...(data.sourceType !== undefined && { sourceType: data.sourceType }),
      ...(data.manifestJson !== undefined && {
        manifestJson: manifestAsRead(
          data.manifestJson,
        ) as unknown as Prisma.InputJsonValue,
      }),
      ...(data.version !== undefined && { version: data.version }),
      createdById: data.createdById ?? null,
      audience: data.audience ?? 'private',
      llmCredentialId: data.llmCredentialId ?? null,
    };
  }
}
