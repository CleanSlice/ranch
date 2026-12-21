// Domain types for platform users.

export enum UserRoleTypes {
  Owner = 'Owner',
  Admin = 'Admin',
  User = 'User',
}

export const ALL_USER_ROLES: UserRoleTypes[] = [
  UserRoleTypes.Owner,
  UserRoleTypes.Admin,
  UserRoleTypes.User,
];

// Roles an admin may assign. Owner exists once and is created at install
// time (POST /init) — the API rejects granting or revoking it.
export const ASSIGNABLE_USER_ROLES: UserRoleTypes[] = [
  UserRoleTypes.Admin,
  UserRoleTypes.User,
];

export enum UserStatusTypes {
  Active = 'active',
  Invited = 'invited',
  Disabled = 'disabled',
}

/**
 * How an account came to be (RANCH-86). Accounts older than the field read
 * as `admin`, and the Owner among them as `setup`.
 */
export enum UserOriginTypes {
  /** Signed up through the app's register page. */
  Self = 'self',
  /** Created by an Owner or Admin, here or through the Ranch agent. */
  Admin = 'admin',
  /** The Owner, made by first-run setup. */
  Setup = 'setup',
}

/** The person who created an account. */
export interface IUserCreator {
  id: string;
  name: string;
}

/** What an account's agent access lists come to (CLEAN-231). */
export enum AgentAccessKindTypes {
  All = 'all',
  AllExcept = 'all_except',
  Only = 'only',
  None = 'none',
}

/** The mark on the user list: the outcome kind and whether it needs a look. */
export interface IUserAgentAccessSummary {
  kind: AgentAccessKindTypes;
  needsReview: boolean;
}

export interface IUserData {
  id: string;
  name: string;
  email: string;
  // Derived from `name` in UserMapper.toEntity — carried on the entity so
  // avatar UIs (userList, user detail) don't each reimplement the same
  // split/slice/uppercase logic.
  initials: string;
  role: UserRoleTypes;
  status: UserStatusTypes;
  // From `UserDto.origin` (RANCH-86). Null when the response did not say.
  origin: UserOriginTypes | null;
  // Who created it; null for a sign-up, the setup Owner, an older account
  // or a removed creator.
  createdBy: IUserCreator | null;
  createdAt: string;
  // From `UserDto.agentAccess`, which only the /users routes carry. Null when
  // the response did not say: nothing is marked, and nothing is assumed.
  agentAccess: IUserAgentAccessSummary | null;
}

export interface ICreateUserData {
  name: string;
  email: string;
  password: string;
  role: UserRoleTypes;
}

export interface IUpdateUserData {
  name?: string;
  email?: string;
  password?: string;
  status?: UserStatusTypes;
}
