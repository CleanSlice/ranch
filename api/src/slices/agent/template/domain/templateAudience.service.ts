import { forwardRef, Inject, Injectable } from '@nestjs/common';
import { IAgentGateway } from '#/agent/agent/domain/agent.gateway';
import { AgentAccessService } from '#/user/agentAccess/domain/agentAccess.service';
import type { IAccessEditor } from '#/user/agentAccess/domain/agentAccess.types';
import { IUserGateway } from '#/user/user/domain/user.gateway';
import { UserRoleTypes } from '#/user/user/domain/user.types';
import type { ICallerParty } from '#/user/auth/domain/auth.types';
import { ITemplateGateway } from './template.gateway';
import type { ITemplateData, TemplateAudienceTypes } from './template.types';

/** An agent a User built from the template, as the warning names it. */
export interface IUserAgentOfTemplate {
  id: string;
  name: string;
  ownerId: string;
  ownerName: string | null;
}

export const TemplateAudienceErrorCodes = {
  HasUserAgents: 'TEMPLATE_AUDIENCE_HAS_USER_AGENTS',
  Changed: 'TEMPLATE_CHANGED',
} as const;

export class TemplateAudienceError extends Error {
  constructor(
    readonly code: (typeof TemplateAudienceErrorCodes)[keyof typeof TemplateAudienceErrorCodes],
    message: string,
    readonly agents?: IUserAgentOfTemplate[],
  ) {
    super(message);
  }
}

export type TemplateAgentsDecisionTypes = 'keep' | 'deny';

export interface ITemplateAudienceChange {
  audience: TemplateAudienceTypes;
  /** Required once the change was refused with HasUserAgents. */
  agents?: TemplateAgentsDecisionTypes;
  /** The template's `updatedAt` the caller read; absent skips the check. */
  version?: string | null;
}

/**
 * Changing a template's audience (RANCH-61, specs/047 Story 3). The caller is
 * already allowed to manage the template (route guard or tool check).
 *
 * Lowering a template from `users` while Users own agents built from it is
 * refused once, naming those agents, so the person decides: keep them, or
 * deny each to its owner through the agent access lists (specs/032). The
 * denials go first and the audience after: a denial that fails leaves the
 * audience as it was, and nothing half-done is reported as done.
 */
@Injectable()
export class TemplateAudienceService {
  constructor(
    private readonly templates: ITemplateGateway,
    @Inject(forwardRef(() => IAgentGateway))
    private readonly agents: IAgentGateway,
    private readonly users: IUserGateway,
    private readonly access: AgentAccessService,
  ) {}

  /** Agents built from the template whose creator holds the User role, inside the caller's view. */
  async userAgentsBuiltFrom(
    caller: ICallerParty | null | undefined,
    templateId: string,
  ): Promise<IUserAgentOfTemplate[]> {
    const built = await this.agents.findByTemplateId(templateId);
    const out: IUserAgentOfTemplate[] = [];
    const owners = new Map<
      string,
      { role: UserRoleTypes; name: string | null } | null
    >();
    for (const agent of built) {
      const ownerId = agent.createdById;
      if (!ownerId) continue;
      if (!owners.has(ownerId)) {
        const user = await this.users.findById(ownerId).catch(() => null);
        owners.set(
          ownerId,
          user
            ? { role: user.role, name: user.name?.trim() || user.email || null }
            : null,
        );
      }
      const owner = owners.get(ownerId);
      if (!owner || owner.role !== UserRoleTypes.User) continue;
      // Never name an agent the caller does not reach (spec 032, FR-008).
      if (caller && !(await this.access.reaches(caller, agent.id))) continue;
      out.push({
        id: agent.id,
        name: agent.name,
        ownerId,
        ownerName: owner.name,
      });
    }
    return out;
  }

  async change(
    caller: ICallerParty | null | undefined,
    template: ITemplateData,
    change: ITemplateAudienceChange,
  ): Promise<ITemplateData> {
    if (
      change.version !== undefined &&
      change.version !== null &&
      change.version !== template.updatedAt.toISOString()
    ) {
      throw new TemplateAudienceError(
        TemplateAudienceErrorCodes.Changed,
        'This template was changed meanwhile. Reload it and try again.',
      );
    }
    if (change.audience === template.audience) return template;

    const lowersFromUsers = template.audience === 'users';
    if (lowersFromUsers) {
      const affected = await this.userAgentsBuiltFrom(caller, template.id);
      if (affected.length > 0 && !change.agents) {
        throw new TemplateAudienceError(
          TemplateAudienceErrorCodes.HasUserAgents,
          'Users have agents built from this template. Say whether to keep them or deny them.',
          affected,
        );
      }
      if (change.agents === 'deny') {
        const editor = editorOf(caller);
        const byOwner = new Map<string, string[]>();
        for (const a of affected) {
          byOwner.set(a.ownerId, [...(byOwner.get(a.ownerId) ?? []), a.id]);
        }
        for (const [ownerId, agentIds] of byOwner) {
          await this.access.adjust(editor, ownerId, {
            allow: [],
            deny: agentIds,
            clear: [],
          });
        }
      }
    }
    return this.templates.setAudience(template.id, change.audience);
  }
}

function editorOf(caller: ICallerParty | null | undefined): IAccessEditor {
  return caller && caller.kind === 'person'
    ? { kind: 'person', userId: caller.userId, role: caller.role }
    : { kind: 'trusted' };
}
