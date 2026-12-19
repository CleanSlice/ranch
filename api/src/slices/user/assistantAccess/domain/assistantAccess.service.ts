import { Injectable, Logger } from '@nestjs/common';
import { McpRegistryService } from '#/mcp/services/mcp-registry.service';
import { TOOL_TOPIC_INFO, type ToolTopic } from '#/mcp/decorators/topics';
import { isToolAudience } from '#/mcp/decorators';
import { CREATOR_OR_OPERATOR_TOOLS } from '#/mcp/tooling';
import { IAgentGateway } from '#/agent/agent/domain';
import { IUserGateway } from '#/user/user/domain';
import { UserRoleTypes } from '#/user/user/domain/user.types';
import type { ICallerParty } from '#/user/auth/domain/auth.types';
import { IAssistantAccessGateway } from './assistantAccess.gateway';
import {
  ASSISTANT_LEVELS,
  ASSISTANT_LEVEL_SUMMARIES,
  AssistantLevel,
  IAbility,
  abilityOf,
  isAssistantLevel,
  levelSet,
  levelsOf,
  withinCeiling,
} from './assistantLevels';
import {
  ASSISTANT_ACCESS_REFUSALS,
  ASSISTANT_ROLE_DEFAULTS,
  AssistantAccessError,
  AssistantAccessErrorCodes,
  AssistantLevelOrCustom,
  AssistantRole,
  IAssistantCustom,
  IAssistantEditor,
  IAssistantListsReach,
  IAssistantGrant,
  IAssistantPerson,
  IAssistantPick,
  IAssistantResolved,
  IAssistantSettingData,
  IAssistantSettingInput,
  isAssistantRole,
} from './assistantAccess.types';

/** A setting as it applies, before it is counted for a view. */
interface IEffective {
  enabled: boolean;
  level: AssistantLevelOrCustom;
  custom: IAssistantCustom | null;
  source: 'role' | 'account';
  updatedAt: Date | null;
  /** The account row's granter of its custom pick (RANCH-8); null otherwise. */
  grantedById: string | null;
}

export interface IAssistantAreaCount {
  key: ToolTopic;
  title: string;
  offered: number;
  available: number;
}

export interface IAssistantLevelInfo {
  key: AssistantLevel;
  title: string;
  summary: string;
  areas: IAssistantAreaCount[];
  /**
   * Of what the level holds, how many abilities work only on agents the
   * person created (CLEAN-254). Not counted in `areas`. Zero for an Admin.
   */
  ownAgentsOnly: number;
}

export interface IAssistantRoleView extends IAssistantResolved {
  /** The stored pick, when the level is custom. */
  pick: IAssistantPick | null;
}

export interface IAssistantAccountView extends IAssistantRoleView {
  userId: string;
  role: UserRoleTypes;
  /** What the account would get without its own setting. */
  roleSetting: IAssistantResolved | null;
  /** Whether the one asking may change it. */
  editable: boolean;
  /** For an Admin editor: the names they may hand out. null ⇒ no such limit. */
  ceiling: string[] | null;
}

export interface IAssistantException {
  userId: string;
  name: string;
  email: string;
  role: UserRoleTypes;
  resolved: IAssistantResolved;
  updatedBy: string | null;
  updatedAt: Date | null;
  /** The pick holds abilities the account's present role cannot have. */
  reducedByRole: boolean;
}

export interface IAssistantOverview {
  assistant: { id: string; name: string } | null;
  roles: Record<AssistantRole, IAssistantRoleView & { accounts: number }>;
  exceptions: IAssistantException[];
  /**
   * Shown until the Owner has decided about Users: with this feature they
   * start on Basic, and those who created agents stopped managing them
   * through the chat. Null once the Users' setting was saved, whatever to,
   * and when no User manages an agent.
   */
  notice: { usersManagingAgents: number } | null;
}

export interface IAssistantCatalogAbility {
  name: string;
  title: string;
  area: ToolTopic;
  effect: 'read' | 'write';
  destructive: boolean;
  minRole: UserRoleTypes;
  levels: AssistantLevel[];
  /**
   * For a person below Admin this works on agents they created and on no
   * other, also when it was ticked for them (CLEAN-254, CLEAN-257).
   */
  ownAgentsOnly: boolean;
}

export interface IAssistantCatalogArea {
  key: ToolTopic;
  title: string;
  order: number;
  abilities: IAssistantCatalogAbility[];
}

export interface IAssistantCatalog {
  areas: IAssistantCatalogArea[];
  alwaysOn: IAssistantCatalogAbility[];
}

/** What a change would take away, and from how many accounts. */
export interface IAssistantLoss {
  accounts: number;
  abilities: number;
  byArea: { area: string; abilities: number }[];
}

/**
 * How one ability of a person's role stands for them (CLEAN-257): theirs to
 * ask for, theirs on agents they created only, or not theirs.
 */
export type AssistantAbilityStateTypes =
  | 'included'
  | 'own_agents_only'
  | 'not_included';

export interface IAssistantMyAbility {
  name: string;
  title: string;
  area: ToolTopic;
  state: AssistantAbilityStateTypes;
  /**
   * It acts on one agent the call names (the tool's audience is
   * `manage-agent`): restart, stop, rename. A console reads it to say what
   * the person may do to an agent somebody else made (CLEAN-259).
   */
  onAgent: boolean;
}

export interface IAssistantMine {
  enabled: boolean;
  level: AssistantLevelOrCustom | 'owner';
  matchesLevel: AssistantLevel | null;
  areas: IAssistantAreaCount[];
  /**
   * Every ability of the person's role with how it stands for them
   * (CLEAN-257). `areas`, `leftOut` and `ownAgentsOnly` are read off this
   * one list, so a count and a name cannot disagree. Nothing above the
   * role, and nobody else's.
   */
  abilities: IAssistantMyAbility[];
  /** What the person's role has and their setting leaves out. */
  leftOut: { name: string; title: string; area: ToolTopic }[];
  /**
   * What their setting holds for agents they created and for no other agent
   * (CLEAN-254, CLEAN-257). Not counted in `areas`, and not in `leftOut`
   * either: it is neither theirs to use on the agents they are shown nor
   * left out of their setting. Two kinds, told apart by `openedByTick`:
   * the agent abilities of a User on a built-in level, which a tick for
   * their account opens for the other agents they reach, and the ones in
   * `CREATOR_OR_OPERATOR_TOOLS`, which no setting opens.
   */
  ownAgentsOnly: {
    name: string;
    title: string;
    area: ToolTopic;
    openedByTick: boolean;
  }[];
}

const LEVEL_TITLES: Record<AssistantLevel, string> = {
  basic: 'Basic',
  standard: 'Standard',
  full: 'Full',
};

const isOwnerEditor = (editor: IAssistantEditor): boolean =>
  editor.kind === 'trusted' || editor.role === UserRoleTypes.Owner;

const versionOf = (at: Date | null | undefined): string | null =>
  at ? at.toISOString() : null;

const sameSet = (a: ReadonlySet<string>, b: ReadonlySet<string>): boolean =>
  a.size === b.size && [...a].every((x) => b.has(x));

/**
 * Who has the Ranch assistant, and what it offers them (CLEAN-240).
 *
 *   setting(person) = the account's own row
 *                  ?? the row of the person's role
 *                  ?? the default of that role (Admin: on, full; User: on, basic)
 *
 *   offered(person) = the names the setting's level or custom pick holds,
 *                     cut down to what the person's role can do at all
 *
 * The Owner, a trusted party and anybody who is not a signed-in Admin or User
 * have no setting: the Owner always has everything, and the rest are decided
 * elsewhere (specs/032). A setting can only take away: the role's ceiling is
 * applied by the tool catalogue before this is asked, and again here, so a
 * pick saved for an account that was an Admin gives a User nothing extra.
 *
 * Settings are read from the database on every call, two rows by primary
 * key, no cache: a change applies to the person's next message (FR-012), and
 * the API runs more than one copy.
 */
@Injectable()
export class AssistantAccessService {
  private readonly logger = new Logger(AssistantAccessService.name);

  constructor(
    private readonly gateway: IAssistantAccessGateway,
    private readonly users: IUserGateway,
    private readonly agents: IAgentGateway,
    private readonly registry: McpRegistryService,
  ) {}

  private lists: IAssistantListsReach | null = null;

  /**
   * The access lists, for the one question the settings ask them
   * (RANCH-79). `AssistantAccessWiring` hands them over once, at start.
   */
  attachReach(lists: IAssistantListsReach): void {
    this.lists = lists;
  }

  // ------------------------------------------------------------ the catalogue

  /** Every tool as the settings see it. Read from the registry each time: it
   *  is a list in memory, and a spec swaps it. */
  abilities(): IAbility[] {
    return this.registry
      .getTools()
      .filter((tool) => isToolAudience(tool.audience))
      .map((tool) =>
        abilityOf({ metadata: tool.metadata, audience: tool.audience! }),
      );
  }

  private governed(): IAbility[] {
    return this.abilities().filter((a) => a.governed);
  }

  /** The agent that is the assistant, or null while there is none. */
  async assistant(): Promise<{ id: string; name: string } | null> {
    const agent = await this.agents.findAdmin();
    return agent ? { id: agent.id, name: agent.name } : null;
  }

  // -------------------------------------------------------------- resolution

  /**
   * What the tool policy and the reach ask. `names: null` means "no setting
   * applies to this caller", never "nothing".
   */
  async grantFor(
    party: ICallerParty | null | undefined,
  ): Promise<IAssistantGrant> {
    if (!party || party.kind !== 'person') {
      return { enabled: true, names: null, level: 'owner', grantedBy: null };
    }
    if (!isAssistantRole(party.role)) {
      return { enabled: true, names: null, level: 'owner', grantedBy: null };
    }
    const effective = await this.effectiveFor(party.userId, party.role);
    return {
      enabled: effective.enabled,
      names: this.offeredNames(party.role, effective),
      level: effective.level,
      // Only a custom pick on the account itself has a granter to bound it
      // by; a role pick is the Owner's (RANCH-8, FR-014).
      grantedBy:
        effective.level === 'custom' && effective.source === 'account'
          ? effective.grantedById
          : null,
    };
  }

  private async effectiveFor(
    userId: string,
    role: AssistantRole,
  ): Promise<IEffective> {
    const own = await this.gateway.findAccount(userId);
    if (own) {
      return {
        ...this.pickFields(own),
        source: 'account',
        grantedById: own.grantedById ?? null,
      };
    }
    return this.effectiveForRole(role);
  }

  private async effectiveForRole(role: AssistantRole): Promise<IEffective> {
    const row = await this.gateway.findRole(role);
    if (row) {
      return { ...this.pickFields(row), source: 'role', grantedById: null };
    }
    return {
      ...ASSISTANT_ROLE_DEFAULTS[role],
      custom: null,
      source: 'role',
      updatedAt: null,
      grantedById: null,
    };
  }

  private pickFields(row: IAssistantSettingData) {
    return {
      enabled: row.enabled,
      level: row.level,
      custom: row.custom,
      updatedAt: row.updatedAt,
    };
  }

  /** The names a setting holds, before the role is considered. */
  private chosenNames(setting: {
    level: AssistantLevelOrCustom;
    custom: IAssistantCustom | null;
  }): Set<string> {
    const governed = this.governed();
    if (setting.level !== 'custom') return levelSet(setting.level, governed);
    // A name that left the catalogue leaves the pick with it.
    const exists = new Set(governed.map((a) => a.name));
    return new Set((setting.custom?.on ?? []).filter((n) => exists.has(n)));
  }

  /** What a role can have at all: the ceiling no setting lifts. */
  private ceilingOf(role: UserRoleTypes): IAbility[] {
    return this.governed().filter((a) => withinCeiling(a, role));
  }

  private offeredNames(
    role: UserRoleTypes,
    setting: { level: AssistantLevelOrCustom; custom: IAssistantCustom | null },
  ): Set<string> {
    const chosen = this.chosenNames(setting);
    return new Set(
      this.ceilingOf(role)
        .filter((a) => chosen.has(a.name))
        .map((a) => a.name),
    );
  }

  /**
   * The agent abilities a setting holds that work only on agents the person
   * created (CLEAN-254). An ability for managing an agent works on every
   * agent a person reaches when it was ticked for them, which is a custom
   * pick. A built-in level, the role's default or one somebody chose, widens
   * nothing: for a User its agent abilities keep the meaning of specs/032,
   * the agents they made. An Admin manages by role, so nothing is held back.
   *
   * The tools in `CREATOR_OR_OPERATOR_TOOLS` refuse anybody below Admin
   * who did not make the agent, ticked or not, so a tick does not take
   * them off this list (CLEAN-257).
   */
  private ownAgentsOnly(
    role: UserRoleTypes,
    setting: { level: AssistantLevelOrCustom; custom: IAssistantCustom | null },
  ): IAbility[] {
    if (role !== UserRoleTypes.User) return [];
    const ticked = setting.level === 'custom';
    const offered = this.offeredNames(role, setting);
    return this.ceilingOf(role).filter(
      (a) =>
        a.audience === 'manage-agent' &&
        offered.has(a.name) &&
        (!ticked || CREATOR_OR_OPERATOR_TOOLS.has(a.name)),
    );
  }

  /** What a setting offers, less what works only on the person's own agents. */
  private usableNames(
    role: UserRoleTypes,
    setting: { level: AssistantLevelOrCustom; custom: IAssistantCustom | null },
  ): Set<string> {
    const usable = this.offeredNames(role, setting);
    for (const ability of this.ownAgentsOnly(role, setting)) {
      usable.delete(ability.name);
    }
    return usable;
  }

  private resolved(
    role: UserRoleTypes,
    effective: IEffective,
  ): IAssistantResolved {
    const offered = this.offeredNames(role, effective);
    const matches =
      effective.level === 'custom'
        ? (ASSISTANT_LEVELS.find((level) =>
            sameSet(offered, this.offeredNames(role, { level, custom: null })),
          ) ?? null)
        : null;
    return {
      enabled: effective.enabled,
      level: effective.level,
      matchesLevel: matches,
      source: effective.source,
      offered: offered.size,
      available: this.ceilingOf(role).length,
      version: versionOf(effective.updatedAt),
    };
  }

  private pickOf(effective: IEffective): IAssistantPick | null {
    if (effective.level !== 'custom' || !effective.custom) return null;
    const governed = this.governed().map((a) => a.name);
    const exists = new Set(governed);
    const known = new Set(effective.custom.known);
    return {
      on: effective.custom.on.filter((n) => exists.has(n)).sort(),
      new: governed.filter((n) => !known.has(n)).sort(),
    };
  }

  // ------------------------------------------------------------------- roles

  async roleView(role: AssistantRole): Promise<IAssistantRoleView> {
    const effective = await this.effectiveForRole(role);
    return { ...this.resolved(role, effective), pick: this.pickOf(effective) };
  }

  async rolePick(role: AssistantRole): Promise<IAssistantPick | null> {
    return this.pickOf(await this.effectiveForRole(role));
  }

  async setRole(
    editor: IAssistantEditor,
    role: AssistantRole,
    input: IAssistantSettingInput,
  ): Promise<IAssistantRoleView> {
    if (!isAssistantRole(role)) {
      throw new AssistantAccessError(
        AssistantAccessErrorCodes.BadRole,
        ASSISTANT_ACCESS_REFUSALS.owner,
      );
    }
    if (!isOwnerEditor(editor)) {
      throw new AssistantAccessError(
        AssistantAccessErrorCodes.NotAllowed,
        ASSISTANT_ACCESS_REFUSALS.roles,
      );
    }
    const before = await this.effectiveForRole(role);
    this.assertFresh(input, before);
    const next = this.merge(role, before, input);
    await this.gateway.saveRole(role, {
      ...next,
      updatedById: editor.kind === 'person' ? editor.userId : null,
    });
    this.audit(editor, `role ${role}`, before, next);
    return this.roleView(role);
  }

  // ---------------------------------------------------------------- accounts

  async accountView(
    editor: IAssistantEditor,
    userId: string,
  ): Promise<IAssistantAccountView> {
    const target = await this.requireTarget(userId);
    const refused = this.refuseEdit(editor, target);
    // The Owner's own page is still a page: it says there is nothing to set.
    const visible =
      refused === null ||
      (target.role === UserRoleTypes.Owner && isOwnerEditor(editor));
    if (!visible) {
      throw new AssistantAccessError(
        AssistantAccessErrorCodes.NotAllowed,
        refused ?? ASSISTANT_ACCESS_REFUSALS.notAllowed,
      );
    }

    if (!isAssistantRole(target.role)) {
      const all = this.ceilingOf(target.role).length;
      return {
        userId,
        role: target.role,
        enabled: true,
        level: 'full',
        matchesLevel: null,
        source: 'owner',
        offered: all,
        available: all,
        version: null,
        pick: null,
        roleSetting: null,
        editable: false,
        ceiling: null,
      };
    }

    const effective = await this.effectiveFor(userId, target.role);
    const ofRole = await this.effectiveForRole(target.role);
    return {
      userId,
      role: target.role,
      ...this.resolved(target.role, effective),
      pick: this.pickOf(effective),
      roleSetting: this.resolved(target.role, ofRole),
      editable: refused === null,
      ceiling: (await this.editorCeiling(editor))?.names ?? null,
    };
  }

  async setAccount(
    editor: IAssistantEditor,
    userId: string,
    input: IAssistantSettingInput,
  ): Promise<IAssistantAccountView> {
    const target = await this.requireEditable(editor, userId);
    const before = await this.effectiveFor(userId, target.role);
    this.assertFresh(
      input,
      before.source === 'account' ? before : { updatedAt: null },
    );
    const next = this.merge(target.role, before, input);

    // An Admin hands out no more than the assistant offers the Admin. Taking
    // the assistant away is always within that.
    const limit = await this.editorCeiling(editor);
    if (limit) this.assertWithin(limit, target.role, next);

    const editorId = editor.kind === 'person' ? editor.userId : null;
    await this.gateway.saveAccount(userId, {
      ...next,
      updatedById: editorId,
      grantedById: grantedByAfter(
        before,
        next,
        editorId,
        // An Admin's own ceiling bounds whatever they leave switched on, so
        // their save counts as stating the pick (RANCH-8, C10).
        input.on !== undefined || limit !== null,
      ),
    });
    this.audit(editor, `account ${userId}`, before, next);
    return this.accountView(editor, userId);
  }

  /**
   * Back to the role's setting. Fine when there was nothing to drop. An
   * Admin is held to their own ceiling here as on a save (RANCH-79).
   */
  async resetAccount(
    editor: IAssistantEditor,
    userId: string,
  ): Promise<IAssistantAccountView> {
    const target = await this.requireEditable(editor, userId);
    const before = await this.effectiveFor(userId, target.role);

    // A reset is a change like any other (RANCH-79): the account ends on its
    // role's setting, and an Admin leaves nobody on more than the Admin has.
    // With nothing to drop nothing changes, so there is nothing to judge.
    const limit = await this.editorCeiling(editor);
    if (limit && before.source === 'account') {
      const ofRole = await this.effectiveForRole(target.role);
      this.assertWithin(limit, target.role, ofRole);
      await this.assertBounded(editor, target, ofRole);
    }

    const removed = await this.gateway.deleteAccount(userId);
    if (removed) {
      this.audit(editor, `account ${userId}`, before, null);
    }
    return this.accountView(editor, userId);
  }

  /** The email next to an id, for an answer a person reads. */
  async emailOf(userId: string): Promise<string | null> {
    return (await this.users.findById(userId))?.email ?? null;
  }

  /**
   * An account is being created by a limited Admin who does not have the
   * assistant (RANCH-8): the account does not get it either. `tx` is the
   * transaction creating it. Writes an exception switching it off only when
   * the role's setting would switch it on; the role's level stays, so
   * switching it on later is the Owner's one click. True when written.
   */
  async withholdFor(
    tx: unknown,
    person: IAssistantPerson,
    creatorId: string,
  ): Promise<boolean> {
    if (!isAssistantRole(person.role)) return false;
    const ofRole = await this.effectiveForRole(person.role);
    if (!ofRole.enabled) return false;
    await this.gateway.saveAccount(
      person.userId,
      {
        enabled: false,
        level: ofRole.level,
        custom: ofRole.custom,
        updatedById: creatorId,
        // A role's pick is the Owner's: no granter to bound it by.
        grantedById: null,
      },
      tx,
    );
    return true;
  }

  /** The exception goes with the account. */
  async removeUser(userId: string): Promise<void> {
    await this.gateway.deleteAccount(userId);
  }

  // ---------------------------------------------------------------- overview

  async overview(editor: IAssistantEditor): Promise<IAssistantOverview> {
    if (!isOwnerEditor(editor)) {
      throw new AssistantAccessError(
        AssistantAccessErrorCodes.NotAllowed,
        ASSISTANT_ACCESS_REFUSALS.roles,
      );
    }
    const [assistant, people, rows, admins, users, usersRow, agents] =
      await Promise.all([
        this.assistant(),
        this.users.findAll(),
        this.gateway.listAccounts(),
        this.roleView(UserRoleTypes.Admin),
        this.roleView(UserRoleTypes.User),
        this.gateway.findRole(UserRoleTypes.User),
        this.agents.findAll(),
      ]);
    const byId = new Map(people.map((p) => [p.id, p]));
    const excepted = new Set(rows.map((r) => r.userId));
    const following = (role: AssistantRole) =>
      people.filter((p) => p.role === role && !excepted.has(p.id)).length;

    const exceptions: IAssistantException[] = [];
    for (const row of rows) {
      const person = byId.get(row.userId);
      // A row whose account is gone, or is the Owner's now, applies to nobody.
      if (!person || !isAssistantRole(person.role)) continue;
      const effective: IEffective = {
        ...this.pickFields(row),
        source: 'account',
        grantedById: row.grantedById ?? null,
      };
      const chosen = this.chosenNames(effective);
      const offered = this.offeredNames(person.role, effective);
      exceptions.push({
        userId: person.id,
        name: person.name,
        email: person.email,
        role: person.role,
        resolved: this.resolved(person.role, effective),
        updatedBy: row.updatedById
          ? (byId.get(row.updatedById)?.name ?? null)
          : null,
        updatedAt: row.updatedAt,
        reducedByRole:
          effective.level === 'custom' && chosen.size > offered.size,
      });
    }

    return {
      assistant,
      roles: {
        [UserRoleTypes.Admin]: {
          ...admins,
          accounts: following(UserRoleTypes.Admin),
        },
        [UserRoleTypes.User]: {
          ...users,
          accounts: following(UserRoleTypes.User),
        },
      } as IAssistantOverview['roles'],
      exceptions,
      notice: this.noticeFor(usersRow !== null, people, agents),
    };
  }

  /**
   * Every ability with the levels it belongs to, area by area: what the
   * Advanced panel draws. The same for every caller; what a role cannot have
   * is told by `minRole`.
   */
  catalog(): IAssistantCatalog {
    const abilities = this.abilities();
    const describe = (ability: IAbility): IAssistantCatalogAbility => ({
      name: ability.name,
      title: ability.title,
      area: ability.area,
      effect: ability.effect,
      destructive: ability.destructive,
      minRole: ability.minRole,
      levels: ability.governed ? levelsOf(ability) : [],
      ownAgentsOnly: CREATOR_OR_OPERATOR_TOOLS.has(ability.name),
    });
    const areas = new Map<ToolTopic, IAssistantCatalogArea>();
    for (const ability of abilities.filter((a) => a.governed)) {
      const info = TOOL_TOPIC_INFO[ability.area];
      const area = areas.get(ability.area) ?? {
        key: ability.area,
        title: info?.title ?? ability.area,
        order: info?.order ?? 0,
        abilities: [],
      };
      area.abilities.push(describe(ability));
      areas.set(ability.area, area);
    }
    return {
      areas: [...areas.values()]
        .map((area) => ({
          ...area,
          abilities: area.abilities.sort((a, b) =>
            a.title.localeCompare(b.title),
          ),
        }))
        .sort((a, b) => a.order - b.order),
      alwaysOn: abilities.filter((a) => !a.governed).map(describe),
    };
  }

  /**
   * Nothing is stored for this: the Owner saving the Users' setting, to
   * anything, is the decision the notice asks for, and that leaves a row.
   */
  private noticeFor(
    usersDecided: boolean,
    people: readonly { id: string; role: UserRoleTypes }[],
    agents: readonly { createdById?: string | null }[],
  ): IAssistantOverview['notice'] {
    if (usersDecided) return null;
    const creators = new Set(
      agents.map((a) => a.createdById).filter((id): id is string => !!id),
    );
    const usersManagingAgents = people.filter(
      (p) => p.role === UserRoleTypes.User && creators.has(p.id),
    ).length;
    return usersManagingAgents > 0 ? { usersManagingAgents } : null;
  }

  // ------------------------------------------------- what a change would cost

  /**
   * What people would lose if a role's setting were changed this way. Asked
   * before a change is made from the chat, where nobody sees a form: the
   * assistant states it and waits for a yes (FR-018). Checks what `setRole`
   * checks and saves nothing.
   */
  async lossForRole(
    editor: IAssistantEditor,
    role: AssistantRole,
    input: IAssistantSettingInput,
  ): Promise<IAssistantLoss> {
    if (!isAssistantRole(role)) {
      throw new AssistantAccessError(
        AssistantAccessErrorCodes.BadRole,
        ASSISTANT_ACCESS_REFUSALS.owner,
      );
    }
    if (!isOwnerEditor(editor)) {
      throw new AssistantAccessError(
        AssistantAccessErrorCodes.NotAllowed,
        ASSISTANT_ACCESS_REFUSALS.roles,
      );
    }
    const before = await this.effectiveForRole(role);
    const next = this.merge(role, before, input);
    const [people, rows] = await Promise.all([
      this.users.findAll(),
      this.gateway.listAccounts(),
    ]);
    const excepted = new Set(rows.map((r) => r.userId));
    return this.loss(
      role,
      before,
      next,
      people.filter((p) => p.role === role && !excepted.has(p.id)).length,
    );
  }

  /** The same for one account. */
  async lossForAccount(
    editor: IAssistantEditor,
    userId: string,
    input: IAssistantSettingInput,
  ): Promise<IAssistantLoss> {
    const target = await this.requireEditable(editor, userId);
    const before = await this.effectiveFor(userId, target.role);
    return this.loss(
      target.role,
      before,
      this.merge(target.role, before, input),
      1,
    );
  }

  private loss(
    role: UserRoleTypes,
    before: Pick<IEffective, 'enabled' | 'level' | 'custom'>,
    after: Pick<IEffective, 'enabled' | 'level' | 'custom'>,
    accounts: number,
  ): IAssistantLoss {
    const have = before.enabled
      ? this.offeredNames(role, before)
      : new Set<string>();
    const keep = after.enabled
      ? this.offeredNames(role, after)
      : new Set<string>();
    const lost = this.ceilingOf(role).filter(
      (a) => have.has(a.name) && !keep.has(a.name),
    );
    const byArea = new Map<ToolTopic, number>();
    for (const ability of lost) {
      byArea.set(ability.area, (byArea.get(ability.area) ?? 0) + 1);
    }
    return {
      accounts,
      abilities: lost.length,
      byArea: [...byArea.entries()]
        .sort(
          (a, b) =>
            (TOOL_TOPIC_INFO[a[0]]?.order ?? 0) -
            (TOOL_TOPIC_INFO[b[0]]?.order ?? 0),
        )
        .map(([area, abilities]) => ({
          area: TOOL_TOPIC_INFO[area]?.title ?? area,
          abilities,
        })),
    };
  }

  /**
   * The level the hub says beside a person's acting token, when the agent is
   * the assistant (contracts/acting.md). Wording only. Null for any other
   * agent, and for a person the assistant is off for: their message is
   * refused by the reach before anybody reads this.
   */
  async actingLevelFor(
    agentId: string,
    person: { userId: string; role: string },
  ): Promise<string | null> {
    const assistant = await this.assistant();
    if (!assistant || assistant.id !== agentId) return null;
    // `role` arrives as the hub's plain string; compare it as one.
    if (person.role === (UserRoleTypes.Owner as string)) return 'owner';
    if (!isAssistantRole(person.role)) return null;
    const effective = await this.effectiveFor(person.userId, person.role);
    return effective.enabled ? effective.level : null;
  }

  // ------------------------------------------------------------- explaining

  /**
   * What each level holds for a role, area by area. Built from the same rule
   * that is enforced, so the assistant explains a level from this and never
   * from text it carries (FR-033).
   */
  levelsFor(role: UserRoleTypes): IAssistantLevelInfo[] {
    return ASSISTANT_LEVELS.map((level) => ({
      key: level,
      title: LEVEL_TITLES[level],
      summary: ASSISTANT_LEVEL_SUMMARIES[level],
      areas: this.areaCounts(
        role,
        this.usableNames(role, { level, custom: null }),
      ),
      ownAgentsOnly: this.ownAgentsOnly(role, { level, custom: null }).length,
    }));
  }

  /**
   * The agents a person created, by id and name (CLEAN-254): what tells
   * "this works on agents you created" from "and this one is not yours".
   * Never the Ranch admin agent, which is the Owner's whoever made it.
   * Whether the person still reaches each is the caller's to ask.
   */
  async createdAgents(userId: string): Promise<{ id: string; name: string }[]> {
    if (!userId) return [];
    return (await this.agents.findAll())
      .filter((agent) => agent.createdById === userId && !agent.isAdmin)
      .map((agent) => ({ id: agent.id, name: agent.name }));
  }

  /** What a person is told about themselves. Nothing about anybody else. */
  async myAccess(
    party: ICallerParty | null | undefined,
  ): Promise<IAssistantMine> {
    const role = party?.kind === 'person' ? party.role : UserRoleTypes.Owner;
    if (party?.kind !== 'person' || !isAssistantRole(role)) {
      const all = new Set(this.ceilingOf(role).map((a) => a.name));
      return {
        enabled: true,
        level: 'owner',
        matchesLevel: null,
        ...this.mineOf(role, all, new Set()),
      };
    }
    const effective = await this.effectiveFor(party.userId, role);
    if (!effective.enabled) {
      return {
        enabled: false,
        level: effective.level,
        matchesLevel: null,
        areas: [],
        abilities: [],
        leftOut: [],
        ownAgentsOnly: [],
      };
    }
    return {
      enabled: true,
      level: effective.level,
      matchesLevel: this.resolved(role, effective).matchesLevel,
      // Counted as theirs: what they can ask for about the agents they are
      // shown. An ability good for their own agents only is named apart.
      ...this.mineOf(
        role,
        this.usableNames(role, effective),
        new Set(this.ownAgentsOnly(role, effective).map((a) => a.name)),
      ),
    };
  }

  /**
   * One pass over the role's ceiling: each ability is the person's, theirs
   * on agents they created only, or not theirs. The counts, the two lists
   * the assistant explains from and the list the console draws all come
   * out of it (CLEAN-257).
   */
  private mineOf(
    role: UserRoleTypes,
    usable: ReadonlySet<string>,
    ownOnly: ReadonlySet<string>,
  ): Pick<IAssistantMine, 'areas' | 'abilities' | 'leftOut' | 'ownAgentsOnly'> {
    const abilities: IAssistantMyAbility[] = this.ceilingOf(role).map((a) => ({
      name: a.name,
      title: a.title,
      area: a.area,
      state: usable.has(a.name)
        ? 'included'
        : ownOnly.has(a.name)
          ? 'own_agents_only'
          : 'not_included',
      onAgent: a.audience === 'manage-agent',
    }));
    const named = (state: AssistantAbilityStateTypes) =>
      abilities
        .filter((a) => a.state === state)
        .map(({ name, title, area }) => ({ name, title, area }));
    return {
      areas: this.areaCounts(
        role,
        new Set(named('included').map((a) => a.name)),
      ),
      abilities,
      leftOut: named('not_included'),
      ownAgentsOnly: named('own_agents_only').map((a) => ({
        ...a,
        openedByTick: !CREATOR_OR_OPERATOR_TOOLS.has(a.name),
      })),
    };
  }

  private areaCounts(
    role: UserRoleTypes,
    offered: ReadonlySet<string>,
  ): IAssistantAreaCount[] {
    const counts = new Map<ToolTopic, IAssistantAreaCount>();
    for (const ability of this.ceilingOf(role)) {
      const info = TOOL_TOPIC_INFO[ability.area];
      const area = counts.get(ability.area) ?? {
        key: ability.area,
        title: info?.title ?? ability.area,
        offered: 0,
        available: 0,
      };
      area.available += 1;
      if (offered.has(ability.name)) area.offered += 1;
      counts.set(ability.area, area);
    }
    return [...counts.values()].sort(
      (a, b) =>
        (TOOL_TOPIC_INFO[a.key]?.order ?? 0) -
        (TOOL_TOPIC_INFO[b.key]?.order ?? 0),
    );
  }

  // ------------------------------------------------------------------- rules

  /**
   * Who may change whose setting. The same people as for the agent lists
   * (specs/032, `refuseAccessEdit`): the Owner changes Admins and Users, an
   * Admin changes Users, nobody changes the Owner's or their own.
   */
  refuseEdit(
    editor: IAssistantEditor,
    target: { id: string; role: UserRoleTypes },
  ): string | null {
    if (target.role === UserRoleTypes.Owner)
      return ASSISTANT_ACCESS_REFUSALS.owner;
    if (editor.kind === 'trusted') return null;
    if (target.id === editor.userId) return ASSISTANT_ACCESS_REFUSALS.self;
    if (editor.role === UserRoleTypes.Owner) return null;
    if (editor.role !== UserRoleTypes.Admin) {
      return ASSISTANT_ACCESS_REFUSALS.notAllowed;
    }
    if (target.role === UserRoleTypes.Admin) {
      return ASSISTANT_ACCESS_REFUSALS.otherAdmin;
    }
    return target.role === UserRoleTypes.User
      ? null
      : ASSISTANT_ACCESS_REFUSALS.notAllowed;
  }

  /**
   * What an Admin editor may hand out: their own switch and their own names;
   * null for the Owner. The switch is kept apart from the names (RANCH-79):
   * "off" and "on, with nothing picked" are the same empty list, and only
   * the second may leave somebody else's assistant on.
   */
  private async editorCeiling(
    editor: IAssistantEditor,
  ): Promise<{ enabled: boolean; names: string[] } | null> {
    if (isOwnerEditor(editor) || editor.kind !== 'person') return null;
    if (!isAssistantRole(editor.role)) return null;
    const own = await this.effectiveFor(editor.userId, editor.role);
    return {
      enabled: own.enabled,
      names: own.enabled ? [...this.offeredNames(editor.role, own)].sort() : [],
    };
  }

  /**
   * The state an account would end in, against its editor's ceiling
   * (RANCH-79): the switch first, then the names. A state with the
   * assistant off is within any ceiling.
   */
  private assertWithin(
    limit: { enabled: boolean; names: string[] },
    role: UserRoleTypes,
    state: {
      enabled: boolean;
      level: AssistantLevelOrCustom;
      custom: IAssistantCustom | null;
    },
  ): void {
    if (!state.enabled) return;
    const own = new Set(limit.names);
    const above = [...this.offeredNames(role, state)]
      .filter((name) => !own.has(name))
      .sort();
    if (!limit.enabled || above.length) {
      throw new AssistantAccessError(
        AssistantAccessErrorCodes.AboveYourOwn,
        ASSISTANT_ACCESS_REFUSALS.aboveYourOwn,
        above.length ? above : undefined,
      );
    }
  }

  /**
   * A role's own pick has nobody behind it (`grantFor` answers no granter),
   * so the agent abilities ticked in it work on every agent the account
   * reaches. An Admin's reset must not land an account there when it reaches
   * an agent the Admin does not (RANCH-79): the names would be within the
   * Admin's ceiling and the agents outside it. A pick an Admin saves needs
   * no such check, it is bounded by the Admin's reach when used (RANCH-8).
   *
   * Asked only when the role's setting opens such an ability at all. While
   * the lists were never handed over nobody can tell, and that is a refusal.
   */
  private async assertBounded(
    editor: IAssistantEditor,
    target: { id: string; role: AssistantRole },
    ofRole: IEffective,
  ): Promise<void> {
    if (!ofRole.enabled || ofRole.level !== 'custom') return;
    const creatorOnly = new Set(
      this.ownAgentsOnly(target.role, ofRole).map((a) => a.name),
    );
    const offered = this.offeredNames(target.role, ofRole);
    const onAnyAgent = this.ceilingOf(target.role).some(
      (a) =>
        a.audience === 'manage-agent' &&
        offered.has(a.name) &&
        !creatorOnly.has(a.name),
    );
    if (!onAnyAgent) return;
    if (this.lists && !(await this.lists.reachesBeyond(editor, target.id))) {
      return;
    }
    throw new AssistantAccessError(
      AssistantAccessErrorCodes.AboveYourOwn,
      ASSISTANT_ACCESS_REFUSALS.beyondYourAgents,
    );
  }

  private async requireTarget(
    userId: string,
  ): Promise<{ id: string; role: UserRoleTypes }> {
    const user = userId ? await this.users.findById(userId) : null;
    if (!user) {
      throw new AssistantAccessError(
        AssistantAccessErrorCodes.UserNotFound,
        ASSISTANT_ACCESS_REFUSALS.userNotFound,
      );
    }
    return { id: user.id, role: user.role };
  }

  private async requireEditable(
    editor: IAssistantEditor,
    userId: string,
  ): Promise<{ id: string; role: AssistantRole }> {
    const target = await this.requireTarget(userId);
    const refused = this.refuseEdit(editor, target);
    if (refused !== null || !isAssistantRole(target.role)) {
      throw new AssistantAccessError(
        AssistantAccessErrorCodes.NotAllowed,
        refused ?? ASSISTANT_ACCESS_REFUSALS.notAllowed,
      );
    }
    return { id: target.id, role: target.role };
  }

  private assertFresh(
    input: IAssistantSettingInput,
    current: { updatedAt: Date | null },
  ): void {
    if (input.version === undefined || input.version === null) return;
    if (input.version !== versionOf(current.updatedAt)) {
      throw new AssistantAccessError(
        AssistantAccessErrorCodes.Stale,
        ASSISTANT_ACCESS_REFUSALS.stale,
      );
    }
  }

  /**
   * What was there, with what was asked for on top. A custom pick is checked
   * against the catalogue and the role here, so nothing is stored that could
   * never apply.
   */
  private merge(
    role: UserRoleTypes,
    before: IEffective,
    input: IAssistantSettingInput,
  ): Pick<IAssistantSettingData, 'enabled' | 'level' | 'custom'> {
    const enabled = input.enabled ?? before.enabled;
    const level = input.level ?? before.level;
    if (level !== 'custom' && !isAssistantLevel(level)) {
      throw new AssistantAccessError(
        AssistantAccessErrorCodes.BadLevel,
        `There is no level "${String(level)}".`,
      );
    }
    if (level !== 'custom') return { enabled, level, custom: null };

    // Custom without a new list keeps the stored pick.
    if (input.on === undefined && before.level === 'custom' && before.custom) {
      return { enabled, level, custom: before.custom };
    }

    const governed = this.governed();
    const byName = new Map(governed.map((a) => [a.name, a]));
    const on = [...new Set(input.on ?? [])].sort();

    const unknown = on.filter((name) => !byName.has(name));
    if (unknown.length) {
      throw new AssistantAccessError(
        AssistantAccessErrorCodes.UnknownAbility,
        ASSISTANT_ACCESS_REFUSALS.unknownAbility,
        unknown,
      );
    }
    const above = on.filter((name) => !withinCeiling(byName.get(name)!, role));
    if (above.length) {
      throw new AssistantAccessError(
        AssistantAccessErrorCodes.AboveRole,
        ASSISTANT_ACCESS_REFUSALS.aboveRole,
        above,
      );
    }
    return {
      enabled,
      level,
      custom: { on, known: governed.map((a) => a.name).sort() },
    };
  }

  /** FR-031: who changed what for whom. Counts and levels, never names of people beyond ids. */
  private audit(
    editor: IAssistantEditor,
    target: string,
    before: {
      enabled: boolean;
      level: string;
      custom: IAssistantCustom | null;
    },
    after: {
      enabled: boolean;
      level: string;
      custom: IAssistantCustom | null;
    } | null,
  ): void {
    const say = (s: typeof before | null) =>
      s
        ? `${s.enabled ? 'on' : 'off'}/${s.level}${
            s.level === 'custom' ? `(${s.custom?.on.length ?? 0})` : ''
          }`
        : 'role setting';
    const who = editor.kind === 'person' ? editor.userId : 'trusted';
    this.logger.log(
      `assistant access: ${who} changed ${target} from ${say(before)} to ${say(after)}`,
    );
  }
}

/**
 * Who stands behind an account's custom pick once it is saved (RANCH-8,
 * FR-014). Its abilities work only on agents that person reaches at the
 * time of use, so the answer follows the act of picking, not the last
 * writer:
 *
 *  - not a custom pick: nobody;
 *  - a pick the editor states (`on` given): whoever saved it, null for a
 *    trusted party, which holds the Owner's power. The Owner saving the
 *    pick a limited Admin made makes it the Owner's, and the reverse;
 *  - the pick only carried along (the switch turned, the level re-chosen as
 *    custom without a list) by the Owner or a trusted party: whoever stood
 *    behind it before. A pick that was the role's is the Owner's and stays
 *    so. An Admin carrying a pick along counts as stating it (the caller
 *    passes `stated`): switching on the Owner's pick must not hand out the
 *    Owner's reach.
 */
export function grantedByAfter(
  before: {
    level: AssistantLevelOrCustom;
    source: 'role' | 'account';
    grantedById: string | null;
  },
  next: { level: AssistantLevelOrCustom },
  editorId: string | null,
  stated: boolean,
): string | null {
  if (next.level !== 'custom') return null;
  if (stated || before.level !== 'custom') return editorId;
  return before.source === 'account' ? before.grantedById : null;
}
