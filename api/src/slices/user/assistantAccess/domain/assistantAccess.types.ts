import { UserRoleTypes } from '#/user/user/domain/user.types';
import type { AssistantLevel } from './assistantLevels';

// Assistant access domain contract (CLEAN-240). Pure types and constants: no
// Prisma, no DTOs, no Nest.

/** The roles a setting can be made for. The Owner always has everything. */
export const ASSISTANT_ROLES = [
  UserRoleTypes.Admin,
  UserRoleTypes.User,
] as const;
export type AssistantRole = (typeof ASSISTANT_ROLES)[number];

export function isAssistantRole(value: unknown): value is AssistantRole {
  return (ASSISTANT_ROLES as readonly unknown[]).includes(value);
}

/** A level, or the Owner's own pick of abilities. */
export type AssistantLevelOrCustom = AssistantLevel | 'custom';

/**
 * A custom pick as stored. `on` is what is offered. `known` is every governed
 * tool name that existed when it was saved: a name in the catalogue and not
 * here appeared later, and is off until someone has looked at it.
 */
export interface IAssistantCustom {
  on: string[];
  known: string[];
}

/** One stored setting: a role's, or an account's exception. */
export interface IAssistantSettingData {
  enabled: boolean;
  level: AssistantLevelOrCustom;
  custom: IAssistantCustom | null;
  updatedById: string | null;
  updatedAt: Date | null;
}

export interface IAssistantAccountData extends IAssistantSettingData {
  userId: string;
  /**
   * Who ticked the custom pick in force (RANCH-8): its abilities work only
   * on agents that person reaches at the time of use. Null for a pick made
   * by a trusted party and for a row that holds no custom pick.
   */
  grantedById?: string | null;
}

/** What an editor asks for. `on` only with `level: 'custom'`. */
export interface IAssistantSettingInput {
  enabled?: boolean;
  level?: AssistantLevelOrCustom;
  on?: string[];
  /** The `version` the editor last saw; a mismatch is refused. */
  version?: string | null;
}

/** With nothing configured (FR-003, FR-009). */
export const ASSISTANT_ROLE_DEFAULTS: Record<
  AssistantRole,
  Pick<IAssistantSettingData, 'enabled' | 'level'>
> = {
  [UserRoleTypes.Admin]: { enabled: true, level: 'full' },
  [UserRoleTypes.User]: { enabled: true, level: 'basic' },
};

/** Where a person's setting comes from. */
export type AssistantSourceTypes = 'owner' | 'role' | 'account';

/** A setting as it applies to one role or one person. */
export interface IAssistantResolved {
  enabled: boolean;
  level: AssistantLevelOrCustom;
  /** For a custom pick that happens to equal a level. */
  matchesLevel: AssistantLevel | null;
  source: AssistantSourceTypes;
  /** Abilities offered, of those the role's console can do at all. */
  offered: number;
  available: number;
  version: string | null;
}

/** A custom pick, for whoever edits it. */
export interface IAssistantPick {
  on: string[];
  /** In the catalogue, not yet seen by whoever saved the pick. */
  new: string[];
}

/** What the tool policy needs: is it on, and which names. */
export interface IAssistantGrant {
  enabled: boolean;
  /** null ⇒ no setting applies to this caller (Owner, trusted, not a person). */
  names: ReadonlySet<string> | null;
  level: AssistantLevelOrCustom | 'owner';
  /**
   * Who made the custom pick in force (RANCH-8, FR-014): the account row's
   * granter. Null for a role pick (only the Owner makes those), a trusted
   * party's pick and anything that is not a custom pick.
   */
  grantedBy: string | null;
}

export interface IAssistantPerson {
  userId: string;
  role: UserRoleTypes;
}

/** Who is changing a setting. A trusted party acts as the Owner. */
export type IAssistantEditor =
  | { kind: 'person'; userId: string; role: UserRoleTypes }
  | { kind: 'trusted' };

/**
 * What the access lists answer the settings (RANCH-79). The settings do not
 * inject the lists, which already ask the settings for each switch:
 * `AssistantAccessWiring` hands this over once, at start.
 */
export interface IAssistantListsReach {
  /** True when `targetId` reaches an agent `editor` does not. */
  reachesBeyond(editor: IAssistantEditor, targetId: string): Promise<boolean>;
}

export const AssistantAccessErrorCodes = {
  UserNotFound: 'USER_NOT_FOUND',
  NotAllowed: 'ASSISTANT_ACCESS_NOT_ALLOWED',
  BadRole: 'ASSISTANT_ROLE_UNKNOWN',
  BadLevel: 'ASSISTANT_LEVEL_UNKNOWN',
  UnknownAbility: 'UNKNOWN_ABILITY',
  AboveRole: 'ABOVE_THE_ROLE',
  AboveYourOwn: 'ABOVE_YOUR_OWN',
  Stale: 'ASSISTANT_ACCESS_STALE',
} as const;
export type AssistantAccessErrorCodeTypes =
  (typeof AssistantAccessErrorCodes)[keyof typeof AssistantAccessErrorCodes];

export const ASSISTANT_ACCESS_REFUSALS = {
  owner:
    'The Owner always has the assistant with everything. There is nothing ' +
    'to change on the Owner account.',
  self: 'You cannot change what the assistant offers you. Ask the Owner.',
  otherAdmin:
    'An Admin cannot change the assistant for another Admin. Ask the Owner.',
  roles: 'Only the Owner decides what a whole role gets from the assistant.',
  notAllowed:
    'Your account cannot change who uses the assistant. Ask the Owner.',
  aboveYourOwn:
    'This would give more than the assistant offers you. Ask the Owner.',
  /** A reset onto a role pick whose agent abilities nobody bounds (RANCH-79). */
  beyondYourAgents:
    'This would let them manage agents you do not have. Ask the Owner.',
  aboveRole: 'These abilities are above what this role can do in the console.',
  unknownAbility: 'These are not abilities the assistant has.',
  stale:
    'This setting was changed by someone else in the meantime. Reload and ' +
    'try again.',
  userNotFound: 'User not found',
} as const;

export class AssistantAccessError extends Error {
  constructor(
    readonly code: AssistantAccessErrorCodeTypes,
    message: string,
    /** The ability names the refusal is about, when it is about names. */
    readonly names?: string[],
  ) {
    super(message);
    this.name = 'AssistantAccessError';
  }
}
