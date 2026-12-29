import { Injectable } from '@nestjs/common';
import { McpConnection } from '@prisma/client';
import { PrismaService } from '#/setup/prisma/prisma.service';
import { IMcpConnectionGateway } from '../domain/mcpConnection.gateway';
import {
  ICreateMcpConnectionData,
  IMcpConnectionData,
} from '../domain/mcpConnection.types';

/** A row without its hash: the hash is looked up by, never handed on. */
function toEntity(record: McpConnection): IMcpConnectionData {
  return {
    id: record.id,
    userId: record.userId,
    label: record.label,
    prefix: record.prefix,
    lastUsedAt: record.lastUsedAt,
    expiresAt: record.expiresAt,
    createdAt: record.createdAt,
    kind: record.kind === 'browser' ? 'browser' : 'key',
    clientHost: record.clientHost,
  };
}

@Injectable()
export class McpConnectionGateway extends IMcpConnectionGateway {
  constructor(private prisma: PrismaService) {
    super();
  }

  async findAll(): Promise<IMcpConnectionData[]> {
    const records = await this.prisma.mcpConnection.findMany({
      orderBy: { createdAt: 'desc' },
    });
    return records.map(toEntity);
  }

  async findByUser(userId: string): Promise<IMcpConnectionData[]> {
    const records = await this.prisma.mcpConnection.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
    });
    return records.map(toEntity);
  }

  countByUser(userId: string): Promise<number> {
    return this.prisma.mcpConnection.count({ where: { userId } });
  }

  async findById(id: string): Promise<IMcpConnectionData | null> {
    const record = await this.prisma.mcpConnection.findUnique({
      where: { id },
    });
    return record ? toEntity(record) : null;
  }

  async findByHash(keyHash: string): Promise<IMcpConnectionData | null> {
    const record = await this.prisma.mcpConnection.findUnique({
      where: { keyHash },
    });
    return record ? toEntity(record) : null;
  }

  async create(data: ICreateMcpConnectionData): Promise<IMcpConnectionData> {
    const record = await this.prisma.mcpConnection.create({
      data: { id: `mcpconn-${crypto.randomUUID()}`, ...data },
    });
    return toEntity(record);
  }

  async delete(id: string): Promise<void> {
    await this.prisma.mcpConnection.deleteMany({ where: { id } });
  }

  async deleteByUser(userId: string): Promise<void> {
    await this.prisma.mcpConnection.deleteMany({ where: { userId } });
  }

  async touchLastUsed(id: string, at: Date): Promise<void> {
    await this.prisma.mcpConnection.updateMany({
      where: { id },
      data: { lastUsedAt: at },
    });
  }
}
