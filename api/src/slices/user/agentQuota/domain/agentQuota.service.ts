import { forwardRef, Inject, Injectable, OnModuleInit } from '@nestjs/common';
import { PrismaService } from '#/setup/prisma/prisma.service';
import { IAgentGateway } from '#/agent/agent/domain/agent.gateway';
import { isOfficialTemplate } from '#/agent/template/domain/officialTemplate';
import { ITemplateGateway } from '#/agent/template/domain/template.gateway';
import {
  AgentAccessService,
  refuseAccessEdit,
} from '#/user/agentAccess/domain/agentAccess.service';
import type { IAccessEditor } from '#/user/agentAccess/domain/agentAccess.types';
import { IUserGateway } from '#/user/user/domain/user.gateway';
import { UserRoleTypes } from '#/user/user/domain/user.types';
import { TemplateAccessService } from '#/user/templateAccess/domain/templateAccess.service';
import {
  isValidQuota,
  MAX_AGENT_QUOTA,
  overBy,
  quotaInForce,
  type QuotaSourceTypes,
} from './quotaRule';

/** One account's quota as the profile card shows it (contracts/api.md). */
export interface IAgentQuotaView {
  quota: number;
  source: QuotaSourceTypes;
  roleQuota: number;
  owned: number;
  over: number;
  /** The account's own row's updatedAt; null while it follows the role. */
  version: string | null;
}

/** What the User role gets, for the Owner's card in Settings → Agents. */
export interface IRoleOfferView {
  quota: number;
  version: string | null;
  templatesForUsers: number;
  differing: {
    id: string;
    name: string;
    email: string;
    quota: number | null;
    added: number;
    removed: number;
  }[];
}

export const AgentQuotaErrorCodes = {
  NotEditable: 'ACCESS_NOT_EDITABLE',
  Invalid: 'QUOTA_INVALID',
  Changed: 'ACCESS_CHANGED',
  UserNotFound: 'USER_NOT_FOUND',
} as const;

export class AgentQuotaError extends Error {
  constructor(
    readonly code: (typeof AgentQuotaErrorCodes)[keyof typeof AgentQuotaErrorCodes],
    message: string,
  ) {
    super(message);
  }
}

const USER_ROLE = UserRoleTypes.User;

/**
 * How many agents a User may own (RANCH-62, specs/048): the User role's
 * number, or one set for the account. Counting only; creating an agent checks
 * it in RANCH-64. Small enough that the rows are read through Prisma here
 * rather than a gateway of their own: two tables of one row each per role or
 * account, no query worth a port.
 */
@Injectable()
export class AgentQuotaService implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly users: IUserGateway,
    @Inject(forwardRef(() => IAgentGateway))
    private readonly agents: IAgentGateway,
    private readonly templates: ITemplateGateway,
    private readonly templateAccess: TemplateAccessService,
    private readonly access: AgentAccessService,
  ) {}

  onModuleInit(): void {
    // An account's own number goes with it.
    this.access.onRemoved((userId) => {
      void this.prisma.userAgentQuota.deleteMany({ where: { userId } });
    });
  }

  /** The quota in force for a User, with how many agents they own. */
  async quotaOf(userId: string): Promise<IAgentQuotaView> {
    const [own, role, owned] = await Promise.all([
      this.prisma.userAgentQuota.findUnique({ where: { userId } }),
      this.prisma.roleAgentQuota.findUnique({ where: { role: USER_ROLE } }),
      this.agents.countOwnedBy(userId),
    ]);
    const q = quotaInForce(own?.quota, role?.quota);
    return {
      ...q,
      owned,
      over: overBy(owned, q.quota),
      version: own?.updatedAt.toISOString() ?? null,
    };
  }

  async view(editor: IAccessEditor, userId: string): Promise<IAgentQuotaView> {
    await this.requireEditable(editor, userId);
    return this.quotaOf(userId);
  }

  async setForUser(
    editor: IAccessEditor,
    userId: string,
    quota: unknown,
    version?: string | null,
  ): Promise<IAgentQuotaView> {
    await this.requireEditable(editor, userId);
    requireValid(quota);
    const own = await this.prisma.userAgentQuota.findUnique({
      where: { userId },
    });
    if (
      version !== undefined &&
      version !== (own?.updatedAt.toISOString() ?? null)
    ) {
      throw changed();
    }
    const updatedById = editor.kind === 'person' ? editor.userId : null;
    await this.prisma.userAgentQuota.upsert({
      where: { userId },
      create: { userId, quota, updatedById },
      update: { quota, updatedById },
    });
    // Lowering it below what the account owns stops nothing (FR-010): the
    // answer's `over` says by how much.
    return this.quotaOf(userId);
  }

  async resetForUser(
    editor: IAccessEditor,
    userId: string,
  ): Promise<IAgentQuotaView> {
    await this.requireEditable(editor, userId);
    await this.prisma.userAgentQuota.deleteMany({ where: { userId } });
    return this.quotaOf(userId);
  }

  async roleOffer(): Promise<IRoleOfferView> {
    const [role, all, own, entries, users] = await Promise.all([
      this.prisma.roleAgentQuota.findUnique({ where: { role: USER_ROLE } }),
      this.templates.findAll(),
      this.prisma.userAgentQuota.findMany(),
      this.templateAccess.countsByUser(),
      this.users.findAll(),
    ]);
    const quotas = new Map(own.map((r) => [r.userId, r.quota]));
    return {
      quota: quotaInForce(null, role?.quota).quota,
      version: role?.updatedAt.toISOString() ?? null,
      templatesForUsers: all.filter(isOfficialTemplate).length,
      differing: users
        .filter(
          (u) =>
            u.role === UserRoleTypes.User &&
            (quotas.has(u.id) || entries.has(u.id)),
        )
        .map((u) => ({
          id: u.id,
          name: u.name,
          email: u.email,
          quota: quotas.get(u.id) ?? null,
          added: entries.get(u.id)?.added ?? 0,
          removed: entries.get(u.id)?.removed ?? 0,
        })),
    };
  }

  /** The Owner's: how many agents every User without their own number may own. */
  async setRoleQuota(
    editor: IAccessEditor,
    quota: unknown,
    version?: string | null,
  ): Promise<IRoleOfferView> {
    requireValid(quota);
    const role = await this.prisma.roleAgentQuota.findUnique({
      where: { role: USER_ROLE },
    });
    if (
      version !== undefined &&
      version !== (role?.updatedAt.toISOString() ?? null)
    ) {
      throw changed();
    }
    const updatedById = editor.kind === 'person' ? editor.userId : null;
    await this.prisma.roleAgentQuota.upsert({
      where: { role: USER_ROLE },
      create: { role: USER_ROLE, quota, updatedById },
      update: { quota, updatedById },
    });
    return this.roleOffer();
  }

  private async requireEditable(
    editor: IAccessEditor,
    userId: string,
  ): Promise<void> {
    const target = await this.users.findById(userId);
    if (!target)
      throw new AgentQuotaError(
        AgentQuotaErrorCodes.UserNotFound,
        'User not found',
      );
    const refusal =
      refuseAccessEdit(editor, { id: target.id, role: target.role }) ??
      (target.role === UserRoleTypes.User
        ? null
        : 'Only a user account has an agent quota; administrators are not counted.');
    if (refusal)
      throw new AgentQuotaError(AgentQuotaErrorCodes.NotEditable, refusal);
  }
}

function requireValid(quota: unknown): asserts quota is number {
  if (!isValidQuota(quota)) {
    throw new AgentQuotaError(
      AgentQuotaErrorCodes.Invalid,
      `The quota is a whole number from 0 to ${MAX_AGENT_QUOTA}.`,
    );
  }
}

function changed(): AgentQuotaError {
  return new AgentQuotaError(
    AgentQuotaErrorCodes.Changed,
    'The quota was changed meanwhile. Reload and try again.',
  );
}
