import type {
  CreateUserDto,
  UpdateUserDto,
} from '#api/data/repositories/api/types.gen';
import {
  AgentAccessKindTypes,
  UserOriginTypes,
  UserRoleTypes,
  UserStatusTypes,
  type ICreateUserData,
  type IUpdateUserData,
  type IUserAgentAccessSummary,
  type IUserCreator,
  type IUserData,
} from '../domain/user.types';

const ROLE_VALUES = new Set<string>(Object.values(UserRoleTypes));
const ORIGIN_VALUES = new Set<string>(Object.values(UserOriginTypes));
const STATUS_VALUES = new Set<string>(Object.values(UserStatusTypes));
const ACCESS_KIND_VALUES = new Set<string>(Object.values(AgentAccessKindTypes));

function str(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

/**
 * Maps the users API onto domain shapes. The generated wire enums share the
 * domain enums' string values but not their TS identity, so role/status values
 * are cast at the DTO boundary.
 */
export class UserMapper {
  toEntity(raw: unknown): IUserData | null {
    if (!raw || typeof raw !== 'object') return null;
    const o = raw as Record<string, unknown>;
    if (typeof o.id !== 'string') return null;
    const name = str(o.name);
    return {
      id: o.id,
      name,
      email: str(o.email),
      initials: this.toInitials(name),
      role: this.toRole(o.role),
      status: this.toStatus(o.status),
      origin: this.toOrigin(o.origin),
      createdBy: this.toCreator(o.createdBy),
      createdAt: str(o.createdAt),
      agentAccess: this.toAgentAccess(o.agentAccess),
    };
  }

  // Absent on a response that does not carry it, and unreadable when the
  // kind is not one this console knows: either way, no mark.
  private toAgentAccess(raw: unknown): IUserAgentAccessSummary | null {
    if (!raw || typeof raw !== 'object') return null;
    const o = raw as Record<string, unknown>;
    if (typeof o.kind !== 'string' || !ACCESS_KIND_VALUES.has(o.kind)) return null;
    return {
      kind: o.kind as AgentAccessKindTypes,
      needsReview: o.needsReview === true,
    };
  }

  toList(raw: unknown): IUserData[] {
    if (!Array.isArray(raw)) return [];
    return raw
      .map((item) => this.toEntity(item))
      .filter((u): u is IUserData => u !== null);
  }

  toCreateDto(input: ICreateUserData): CreateUserDto {
    return {
      name: input.name,
      email: input.email,
      password: input.password,
      role: input.role as unknown as CreateUserDto['role'],
    };
  }

  toUpdateDto(input: IUpdateUserData): UpdateUserDto {
    return {
      name: input.name,
      email: input.email,
      password: input.password,
      status: input.status as unknown as UpdateUserDto['status'],
    };
  }

  toRoleBody(role: UserRoleTypes): NonNullable<CreateUserDto['role']> {
    return role as unknown as NonNullable<CreateUserDto['role']>;
  }

  private toRole(raw: unknown): UserRoleTypes {
    return typeof raw === 'string' && ROLE_VALUES.has(raw)
      ? (raw as UserRoleTypes)
      : UserRoleTypes.User;
  }

  // Unknown or absent: no mark, nothing assumed (RANCH-86).
  private toOrigin(raw: unknown): UserOriginTypes | null {
    return typeof raw === 'string' && ORIGIN_VALUES.has(raw)
      ? (raw as UserOriginTypes)
      : null;
  }

  private toCreator(raw: unknown): IUserCreator | null {
    if (!raw || typeof raw !== 'object') return null;
    const o = raw as Record<string, unknown>;
    if (typeof o.id !== 'string' || o.id === '') return null;
    return { id: o.id, name: str(o.name) };
  }

  private toStatus(raw: unknown): UserStatusTypes {
    return typeof raw === 'string' && STATUS_VALUES.has(raw)
      ? (raw as UserStatusTypes)
      : UserStatusTypes.Active;
  }

  private toInitials(name: string): string {
    return name
      .split(' ')
      .filter(Boolean)
      .map((p) => p[0])
      .slice(0, 2)
      .join('')
      .toUpperCase();
  }
}
