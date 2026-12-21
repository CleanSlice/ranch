import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '#/setup/prisma/prisma.service';
import { secretValueHash } from '#/setup/prisma/secretColumns/secretColumns';
import {
  IAgentLink,
  IAgentPeerData,
  ICreatePeerInput,
  ISetVisitorsInput,
  IPeerGateway,
  IPeersServedState,
  IUpdateSnapshotInput,
  PeerOrigins,
} from '../domain';
import { PeerMapper } from './peer.mapper';

@Injectable()
export class PeerGateway extends IPeerGateway {
  constructor(
    private prisma: PrismaService,
    private mapper: PeerMapper,
  ) {
    super();
  }

  async listByAgent(agentId: string): Promise<IAgentPeerData[]> {
    const records = await this.prisma.agentPeer.findMany({
      where: { agentId },
      orderBy: { createdAt: 'asc' },
    });
    return records.map((record) => this.mapper.toEntity(record));
  }

  async listExternal(): Promise<IAgentPeerData[]> {
    const records = await this.prisma.agentPeer.findMany({
      where: { origin: PeerOrigins.External },
      orderBy: { createdAt: 'asc' },
    });
    return records.map((record) => this.mapper.toEntity(record));
  }

  async listInternalLinks(): Promise<IAgentLink[]> {
    // Only the two ids are selected: the pair credential never leaves the
    // table for this read.
    const records = await this.prisma.agentPeer.findMany({
      where: { origin: PeerOrigins.Internal, peerAgentId: { not: null } },
      select: { agentId: true, peerAgentId: true },
      orderBy: { createdAt: 'asc' },
    });
    const links: IAgentLink[] = [];
    for (const record of records) {
      if (record.peerAgentId) {
        links.push({
          agentId: record.agentId,
          peerAgentId: record.peerAgentId,
        });
      }
    }
    return links;
  }

  async findById(id: string): Promise<IAgentPeerData | null> {
    const record = await this.prisma.agentPeer.findUnique({ where: { id } });
    return record ? this.mapper.toEntity(record) : null;
  }

  async findByPair(
    agentId: string,
    peerAgentId: string,
  ): Promise<IAgentPeerData | null> {
    const record = await this.prisma.agentPeer.findUnique({
      where: { agentId_peerAgentId: { agentId, peerAgentId } },
    });
    return record ? this.mapper.toEntity(record) : null;
  }

  async findByCardUrl(
    agentId: string,
    cardUrl: string,
    ownerUserId: string | null,
  ): Promise<IAgentPeerData | null> {
    const record = await this.prisma.agentPeer.findFirst({
      where: { agentId, cardUrl, origin: PeerOrigins.External, ownerUserId },
    });
    return record ? this.mapper.toEntity(record) : null;
  }

  /**
   * By the hash of the credential (RANCH-79): the stored token is sealed
   * once the installation has a key, a different string in every row, and
   * equals nothing a caller presents. The client writes `tokenHash` with
   * the token on every write, key or no key (setup/prisma/secretColumns).
   *
   * A row from before the column has no hash until the next start fills it
   * in, and its token is still plain: it is found by the token, and only
   * such a row is. The fallback goes when no installation can still hold a
   * row without a hash.
   */
  async findByToken(token: string): Promise<IAgentPeerData | null> {
    const record =
      (await this.prisma.agentPeer.findUnique({
        where: { tokenHash: secretValueHash(token) },
      })) ??
      (await this.prisma.agentPeer.findFirst({
        where: { token, tokenHash: null },
      }));
    return record ? this.mapper.toEntity(record) : null;
  }

  // `@@unique([agentId, peerAgentId])` turns a concurrent double-connect into
  // a P2002 instead of two connections to the same peer; the caller decides
  // what to do with it.
  async create(input: ICreatePeerInput): Promise<IAgentPeerData> {
    const record = await this.prisma.agentPeer.create({
      data: {
        agentId: input.agentId,
        peerAgentId: input.peerAgentId,
        origin: input.origin,
        token: input.token,
        outboundToken: input.outboundToken ?? null,
        cardSnapshot: input.cardSnapshot as unknown as Prisma.InputJsonValue,
        cardUrl: input.cardUrl,
        cardReadAt: input.cardReadAt,
        createdById: input.createdById ?? null,
        ownerUserId: input.ownerUserId ?? null,
      },
    });
    return this.mapper.toEntity(record);
  }

  async setVisitors(
    id: string,
    input: ISetVisitorsInput,
  ): Promise<IAgentPeerData> {
    const record = await this.prisma.agentPeer.update({
      where: { id },
      data: {
        openToVisitors: input.open,
        // Who opened it; closing it leaves no opener behind.
        openedById: input.open ? input.byUserId : null,
        openedAt: input.open ? new Date() : null,
        needsReview: false,
      },
    });
    return this.mapper.toEntity(record);
  }

  async updateSnapshot(
    id: string,
    input: IUpdateSnapshotInput,
  ): Promise<IAgentPeerData> {
    const record = await this.prisma.agentPeer.update({
      where: { id },
      data: {
        cardSnapshot: input.cardSnapshot as unknown as Prisma.InputJsonValue,
        cardUrl: input.cardUrl,
        cardReadAt: input.cardReadAt,
        // undefined = keep the stored credential; null = clear it.
        ...(input.outboundToken !== undefined
          ? { outboundToken: input.outboundToken }
          : {}),
      },
    });
    return this.mapper.toEntity(record);
  }

  async delete(id: string): Promise<void> {
    await this.prisma.agentPeer.delete({ where: { id } });
  }

  async recordPeersServed(agentId: string, hash: string): Promise<void> {
    await this.prisma.agent.update({
      where: { id: agentId },
      data: { peersServedAt: new Date(), peersServedHash: hash },
    });
  }

  async readPeersServed(agentId: string): Promise<IPeersServedState | null> {
    const agent = await this.prisma.agent.findUnique({
      where: { id: agentId },
      select: { peersServedAt: true, peersServedHash: true },
    });
    if (!agent?.peersServedAt || !agent.peersServedHash) return null;
    return {
      servedAt: agent.peersServedAt.toISOString(),
      hash: agent.peersServedHash,
    };
  }
}
