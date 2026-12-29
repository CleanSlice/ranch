import { forwardRef, Inject, Injectable, OnModuleInit } from '@nestjs/common';
import { IAgentGateway } from '#/agent/agent/domain/agent.gateway';
import {
  isAssistantOwnTemplate,
  isOfficialTemplate,
} from '#/agent/template/domain/officialTemplate';
import { ITemplateGateway } from '#/agent/template/domain/template.gateway';
import type { ITemplateData } from '#/agent/template/domain/template.types';
import { TemplateVisibilityService } from '#/agent/template/domain/templateVisibility.service';
import {
  AgentAccessService,
  refuseAccessEdit,
} from '#/user/agentAccess/domain/agentAccess.service';
import type { IAccessEditor } from '#/user/agentAccess/domain/agentAccess.types';
import type { ICallerParty } from '#/user/auth/domain/auth.types';
import { IUserGateway } from '#/user/user/domain/user.gateway';
import { UserRoleTypes } from '#/user/user/domain/user.types';
import { ITemplateAccessGateway } from './templateAccess.gateway';
import {
  TemplateAccessError,
  TemplateAccessErrorCodes,
  type IOwnedAgentRow,
  type ITemplateAccessChange,
  type ITemplateAccessState,
  type ITemplateAccessView,
} from './templateAccess.types';
import { entryNeeded, offeredIds, type ITemplateEntry } from './templateOffer';

/**
 * Which templates one User gets (RANCH-62, specs/048): the User role's
 * templates (the Users audience, RANCH-61) adjusted per account.
 *
 * The editor works inside their own view of templates (RANCH-61's rule): an
 * Administrator sees and names only templates they can see, and entries
 * about any other template are kept as they are and never shown (FR-004).
 * Who may edit whom is agent access's rule (`refuseAccessEdit`), and only a
 * User account has exceptions.
 */
@Injectable()
export class TemplateAccessService implements OnModuleInit {
  constructor(
    private readonly gateway: ITemplateAccessGateway,
    private readonly templates: ITemplateGateway,
    private readonly visibility: TemplateVisibilityService,
    private readonly users: IUserGateway,
    @Inject(forwardRef(() => IAgentGateway))
    private readonly agents: IAgentGateway,
    private readonly access: AgentAccessService,
  ) {}

  onModuleInit(): void {
    // The exceptions go with the account, as its agent access does.
    this.access.onRemoved((userId) => {
      void this.removeUser(userId);
    });
  }

  /** The ids a User gets, for the app's New agent page (RANCH-64). */
  async offered(userId: string): Promise<Set<string>> {
    const [all, state] = await Promise.all([
      this.templates.findAll(),
      this.gateway.load(userId),
    ]);
    const live = new Set(
      all.filter((t) => !isAssistantOwnTemplate(t)).map((t) => t.id),
    );
    const got = offeredIds(roleIds(all), state.entries);
    return new Set([...got].filter((id) => live.has(id)));
  }

  async view(
    editor: IAccessEditor,
    userId: string,
  ): Promise<ITemplateAccessView> {
    await this.requireEditable(editor, userId);
    const [visible, state] = await Promise.all([
      this.visibleTo(editor),
      this.gateway.load(userId),
    ]);
    return toView(visible, state);
  }

  async replace(
    editor: IAccessEditor,
    userId: string,
    change: ITemplateAccessChange,
  ): Promise<ITemplateAccessView> {
    await this.requireEditable(editor, userId);
    const added = uniq(change.added);
    const removed = uniq(change.removed);
    if (added.some((id) => removed.includes(id))) {
      throw new TemplateAccessError(
        TemplateAccessErrorCodes.ListsOverlap,
        'A template cannot be both added and taken away.',
      );
    }
    const [visible, all, state] = await Promise.all([
      this.visibleTo(editor),
      this.templates.findAll(),
      this.gateway.load(userId),
    ]);
    const inView = new Set(visible.map((t) => t.id));
    // A template the editor cannot see and one that does not exist are the
    // same unknown template (RANCH-61, FR-005).
    if ([...added, ...removed].some((id) => !inView.has(id))) {
      throw new TemplateAccessError(
        TemplateAccessErrorCodes.NotFound,
        'Template not found',
      );
    }
    if (
      change.version !== undefined &&
      change.version !== (state.updatedAt?.toISOString() ?? null)
    ) {
      throw new TemplateAccessError(
        TemplateAccessErrorCodes.Changed,
        "This user's templates were changed meanwhile. Reload and try again.",
      );
    }

    const entries: ITemplateEntry[] = [
      // Entries about templates outside the editor's view stay as they are.
      ...state.entries.filter((e) => !inView.has(e.templateId)),
      ...added.map((templateId) => ({ templateId, list: 'added' as const })),
      ...removed.map((templateId) => ({
        templateId,
        list: 'removed' as const,
      })),
    ];

    // What the account stops getting, and the agents it owns built from it.
    const role = roleIds(all);
    const before = offeredIds(role, state.entries);
    const after = offeredIds(role, entries);
    const lost = [...before].filter((id) => !after.has(id));
    const owned = lost.length
      ? await this.ownedBuiltFrom(editor, userId, lost)
      : [];
    if (owned.length && !change.agents) {
      throw new TemplateAccessError(
        TemplateAccessErrorCodes.HasAgents,
        'This user has agents built from a template you are taking away. Say whether to keep them or deny them.',
        owned,
      );
    }
    if (owned.length && change.agents === 'deny') {
      // The denial goes first: one that fails leaves the exceptions as they were.
      await this.access.adjust(editor, userId, {
        allow: [],
        deny: owned.map((a) => a.id),
        clear: [],
      });
    }
    const saved = await this.gateway.save(
      userId,
      entries,
      editor.kind === 'person' ? editor.userId : null,
    );
    return toView(visible, saved);
  }

  /** Every User with an exception, for the Owner's role card. */
  countsByUser(): Promise<Map<string, { added: number; removed: number }>> {
    return this.gateway.countsByUser();
  }

  removeUser(userId: string): Promise<void> {
    return this.gateway.removeUser(userId);
  }

  private async requireEditable(
    editor: IAccessEditor,
    userId: string,
  ): Promise<void> {
    const target = await this.users.findById(userId);
    if (!target) {
      throw new TemplateAccessError(
        TemplateAccessErrorCodes.UserNotFound,
        'User not found',
      );
    }
    const refusal =
      refuseAccessEdit(editor, { id: target.id, role: target.role }) ??
      (target.role === UserRoleTypes.User
        ? null
        : 'Only a user account gets templates by exception; an administrator sees templates by their audience.');
    if (refusal) {
      throw new TemplateAccessError(
        TemplateAccessErrorCodes.NotEditable,
        refusal,
      );
    }
  }

  /** Not the assistant's own: it is nobody's choice, so no exception names it (RANCH-117). */
  private async visibleTo(editor: IAccessEditor): Promise<ITemplateData[]> {
    const visible = await this.visibility.listFor(callerOf(editor));
    return visible.filter((t) => !isAssistantOwnTemplate(t));
  }

  private async ownedBuiltFrom(
    editor: IAccessEditor,
    userId: string,
    templateIds: string[],
  ): Promise<IOwnedAgentRow[]> {
    const out: IOwnedAgentRow[] = [];
    const caller = callerOf(editor);
    for (const templateId of templateIds) {
      for (const agent of await this.agents.findByTemplateId(templateId)) {
        if (agent.createdById !== userId) continue;
        // Never name an agent the editor does not reach (spec 032, FR-008).
        if (!(await this.access.reaches(caller, agent.id))) continue;
        out.push({ id: agent.id, name: agent.name, templateId });
      }
    }
    return out;
  }
}

function roleIds(all: ITemplateData[]): string[] {
  return all.filter(isOfficialTemplate).map((t) => t.id);
}

function uniq(ids: readonly string[] | undefined): string[] {
  return [
    ...new Set((ids ?? []).filter((id) => typeof id === 'string' && id !== '')),
  ];
}

/** The editor as the visibility and reach rules read a caller. */
function callerOf(editor: IAccessEditor): ICallerParty {
  return editor.kind === 'person'
    ? { kind: 'person', userId: editor.userId, role: editor.role }
    : { kind: 'guest' };
}

function toView(
  visible: ITemplateData[],
  state: ITemplateAccessState,
): ITemplateAccessView {
  const byId = new Map(visible.map((t) => [t.id, t]));
  const row = (t: ITemplateData) => ({
    id: t.id,
    name: t.name,
    audience: t.audience,
  });
  const entries = state.entries.filter((e) => byId.has(e.templateId));
  const got = offeredIds(roleIds(visible), entries);
  const addedIds = new Set(
    entries.filter((e) => e.list === 'added').map((e) => e.templateId),
  );
  const entryRows = (list: 'added' | 'removed') =>
    entries
      .filter((e) => e.list === list)
      .map((e) => {
        const t = byId.get(e.templateId)!;
        return { ...row(t), needed: entryNeeded(e, isOfficialTemplate(t)) };
      });
  return {
    followsRole: entries.length === 0,
    templates: visible
      .filter((t) => got.has(t.id))
      .map((t) => ({
        ...row(t),
        source:
          addedIds.has(t.id) && !isOfficialTemplate(t)
            ? ('added' as const)
            : ('role' as const),
      })),
    added: entryRows('added'),
    removed: entryRows('removed'),
    version: state.updatedAt?.toISOString() ?? null,
  };
}
