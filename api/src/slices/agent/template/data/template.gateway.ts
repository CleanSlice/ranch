import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  S3Client,
  ListObjectsV2Command,
  DeleteObjectsCommand,
} from '@aws-sdk/client-s3';
import { PrismaService } from '#/setup/prisma/prisma.service';
import { ISettingGateway } from '#/setting/domain';
import { ITemplateGateway } from '../domain/template.gateway';
import {
  ITemplateData,
  ICreateTemplateData,
  IUpdateTemplateData,
  TemplateAudienceTypes,
} from '../domain/template.types';
import {
  manifestAsRead,
  manifestHoldsSecret,
  sourceUrlAsRead,
} from '../domain/manifestAsRead';
import {
  assertTemplateId,
  isStoredTemplateId,
  templateKeyPrefix,
} from '../domain/templateId';
import { TemplateMapper } from './template.mapper';

@Injectable()
export class TemplateGateway extends ITemplateGateway {
  private readonly logger = new Logger(TemplateGateway.name);

  constructor(
    private prisma: PrismaService,
    private mapper: TemplateMapper,
    private settings: ISettingGateway,
  ) {
    super();
  }

  async findAll(): Promise<ITemplateData[]> {
    const records = await this.prisma.template.findMany({
      orderBy: { name: 'asc' },
      include: {
        skills: { select: { id: true } },
        mcpServers: { select: { id: true } },
      },
    });
    return records.map((r) => this.mapper.toEntity(r));
  }

  async findById(id: string): Promise<ITemplateData | null> {
    const record = await this.prisma.template.findUnique({
      where: { id },
      include: {
        skills: { select: { id: true } },
        mcpServers: { select: { id: true } },
      },
    });
    return record ? this.mapper.toEntity(record) : null;
  }

  async create(data: ICreateTemplateData): Promise<ITemplateData> {
    const record = await this.prisma.template.create({
      data: this.mapper.toCreate(data),
      include: {
        skills: { select: { id: true } },
        mcpServers: { select: { id: true } },
      },
    });
    return this.mapper.toEntity(record);
  }

  async createWithId(
    data: ICreateTemplateData & { id: string },
  ): Promise<ITemplateData> {
    // The one way a row gets an id somebody chose (an install, the built-in
    // template): one path segment, or no row (RANCH-79).
    assertTemplateId(data.id);
    const record = await this.prisma.template.create({
      data: { ...this.mapper.toCreate(data), id: data.id },
      include: {
        skills: { select: { id: true } },
        mcpServers: { select: { id: true } },
      },
    });
    return this.mapper.toEntity(record);
  }

  async update(id: string, data: IUpdateTemplateData): Promise<ITemplateData> {
    const record = await this.prisma.template.update({
      where: { id },
      data: {
        ...(data.name && { name: data.name }),
        ...(data.description && { description: data.description }),
        ...(data.image && { image: data.image }),
        ...(data.defaultConfig && {
          defaultConfig: data.defaultConfig as unknown as Prisma.InputJsonValue,
        }),
        ...(data.defaultResources && {
          defaultResources:
            data.defaultResources as unknown as Prisma.InputJsonValue,
        }),
        ...(data.defaultKnowledgeIds !== undefined && {
          defaultKnowledgeIds: data.defaultKnowledgeIds,
        }),
        ...(data.paddockConfig !== undefined && {
          paddockConfig: data.paddockConfig as unknown as Prisma.InputJsonValue,
        }),
        // Kept as they are read: a row never stores what a read withholds
        // (RANCH-79).
        ...(data.sourceUrl !== undefined && {
          sourceUrl: sourceUrlAsRead(data.sourceUrl),
        }),
        ...(data.sourceType !== undefined && { sourceType: data.sourceType }),
        ...(data.manifestJson !== undefined && {
          manifestJson:
            data.manifestJson === null
              ? Prisma.JsonNull
              : (manifestAsRead(
                  data.manifestJson,
                ) as unknown as Prisma.InputJsonValue),
        }),
        ...(data.version !== undefined && { version: data.version }),
        ...(data.llmCredentialId !== undefined && {
          llmCredentialId: data.llmCredentialId,
        }),
      },
      include: {
        skills: { select: { id: true } },
        mcpServers: { select: { id: true } },
      },
    });
    return this.mapper.toEntity(record);
  }

  async setSkills(id: string, skillIds: string[]): Promise<ITemplateData> {
    const record = await this.prisma.template.update({
      where: { id },
      data: {
        skills: { set: skillIds.map((skillId) => ({ id: skillId })) },
      },
      include: {
        skills: { select: { id: true } },
        mcpServers: { select: { id: true } },
      },
    });
    return this.mapper.toEntity(record);
  }

  async setMcps(id: string, mcpServerIds: string[]): Promise<ITemplateData> {
    const record = await this.prisma.template.update({
      where: { id },
      data: {
        mcpServers: { set: mcpServerIds.map((mid) => ({ id: mid })) },
      },
      include: {
        skills: { select: { id: true } },
        mcpServers: { select: { id: true } },
      },
    });
    return this.mapper.toEntity(record);
  }

  async setToolAllowlist(
    id: string,
    toolNames: string[] | null,
  ): Promise<ITemplateData> {
    const record = await this.prisma.template.update({
      where: { id },
      // null clears the column, which the mapper reads as "every tool".
      data: { toolAllowlist: toolNames === null ? Prisma.DbNull : toolNames },
      include: {
        skills: { select: { id: true } },
        mcpServers: { select: { id: true } },
      },
    });
    return this.mapper.toEntity(record);
  }

  async setAudience(
    id: string,
    audience: TemplateAudienceTypes,
    tx?: unknown,
  ): Promise<ITemplateData> {
    const db = (tx as Prisma.TransactionClient | undefined) ?? this.prisma;
    const record = await db.template.update({
      where: { id },
      data: { audience },
      include: {
        skills: { select: { id: true } },
        mcpServers: { select: { id: true } },
      },
    });
    return this.mapper.toEntity(record);
  }

  async touch(id: string): Promise<ITemplateData> {
    const record = await this.prisma.template.update({
      where: { id },
      data: { updatedAt: new Date() },
      include: {
        skills: { select: { id: true } },
        mcpServers: { select: { id: true } },
      },
    });
    return this.mapper.toEntity(record);
  }

  /**
   * Rewrites each row that holds a credential its manifest or its address
   * spelled out, and says which rows those were (RANCH-79). Until this
   * change an install kept the manifest as the archive wrote it and the
   * address as it was cloned; a read no longer returns either credential,
   * and this takes them out of the table as well. A row that holds none is
   * not touched, a rewritten row holds none, so the pass does its work once
   * and finds nothing afterwards. `updatedAt` is written back as it was:
   * nothing about the template changed that a person did.
   */
  async rewriteStoredAsRead(): Promise<{ id: string; name: string }[]> {
    const records = await this.prisma.template.findMany({
      select: {
        id: true,
        name: true,
        manifestJson: true,
        sourceUrl: true,
        updatedAt: true,
      },
    });
    const rewritten: { id: string; name: string }[] = [];
    for (const record of records) {
      const manifestHolds = manifestHoldsSecret(record.manifestJson);
      const sourceUrl = sourceUrlAsRead(record.sourceUrl);
      const urlHolds = sourceUrl !== record.sourceUrl;
      if (!manifestHolds && !urlHolds) continue;
      try {
        await this.prisma.template.update({
          where: { id: record.id },
          data: {
            ...(manifestHolds && {
              manifestJson: manifestAsRead(
                record.manifestJson,
              ) as unknown as Prisma.InputJsonValue,
            }),
            ...(urlHolds && { sourceUrl }),
            updatedAt: record.updatedAt,
          },
          select: { id: true },
        });
        rewritten.push({ id: record.id, name: record.name });
      } catch (err) {
        // One row that cannot be written does not keep the rest as they
        // are; the next start tries it again. A read withholds the
        // credential either way.
        this.logger.warn(
          `Template ${record.id}: the stored credential could not be removed: ${(err as Error).name}`,
        );
      }
    }
    return rewritten;
  }

  async countAgents(id: string): Promise<number> {
    return this.prisma.agent.count({ where: { templateId: id } });
  }

  async delete(id: string): Promise<void> {
    await this.prisma.template.delete({ where: { id } });
    // A row whose id is not one path segment can be removed, and that is
    // all: `templates/<id>/` would be a folder inside another template, so
    // no key is built from it and no stored file goes with it (RANCH-79).
    if (!isStoredTemplateId(id)) {
      this.logger.warn(
        'A template whose id is not one path segment was deleted; its row is gone and no stored file was touched.',
      );
      return;
    }
    try {
      await this.wipeS3Prefix(templateKeyPrefix(id));
    } catch (err) {
      this.logger.warn(
        `S3 cleanup failed for template ${id}: ${(err as Error).message}`,
      );
    }
  }

  private async wipeS3Prefix(prefix: string): Promise<void> {
    const conn = await this.tryConnectS3();
    if (!conn) return;
    const { client, bucket } = conn;

    let continuationToken: string | undefined;
    do {
      const list = await client.send(
        new ListObjectsV2Command({
          Bucket: bucket,
          Prefix: prefix,
          ContinuationToken: continuationToken,
        }),
      );
      const keys = (list.Contents ?? [])
        .map((o) => o.Key)
        .filter((k): k is string => Boolean(k));
      if (keys.length > 0) {
        await client.send(
          new DeleteObjectsCommand({
            Bucket: bucket,
            Delete: { Objects: keys.map((Key) => ({ Key })), Quiet: true },
          }),
        );
      }
      continuationToken = list.IsTruncated
        ? list.NextContinuationToken
        : undefined;
    } while (continuationToken);
  }

  private async tryConnectS3(): Promise<{
    client: S3Client;
    bucket: string;
  } | null> {
    const get = async (name: string): Promise<string> => {
      const setting = await this.settings.findByKey('integrations', name);
      const value = setting?.value;
      return typeof value === 'string' ? value : '';
    };
    const [bucket, region, accessKeyId, secretAccessKey, endpoint] =
      await Promise.all([
        get('s3_bucket'),
        get('aws_region'),
        get('aws_access_key_id'),
        get('aws_secret_access_key'),
        get('s3_endpoint'),
      ]);
    if (!bucket || !accessKeyId || !secretAccessKey) return null;

    const client = new S3Client({
      region: region || 'us-east-1',
      credentials: { accessKeyId, secretAccessKey },
      ...(endpoint ? { endpoint, forcePathStyle: true } : {}),
    });
    return { client, bucket };
  }
}
