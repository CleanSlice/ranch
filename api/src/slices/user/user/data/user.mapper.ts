import { Injectable } from '@nestjs/common';
import { User } from '@prisma/client';
import {
  IUserData,
  ICreateUserData,
  UserRoleTypes,
  UserOriginTypes,
  ALL_USER_ORIGINS,
  ALL_USER_ROLES,
  ASSIGNABLE_USER_ROLES,
} from '../domain';

const VALID_ROLES = new Set<string>(ALL_USER_ROLES);
const VALID_ORIGINS = new Set<string>(ALL_USER_ORIGINS);

/** What the user routes read along with an account: its creator's name. */
export const USER_CREATOR_INCLUDE = {
  createdBy: { select: { id: true, name: true } },
} as const;

/** A stored account, with its creator when the read asked for it. */
export type UserRecord = User & {
  createdBy?: { id: string; name: string } | null;
};
const ASSIGNABLE_ROLES = new Set<string>(ASSIGNABLE_USER_ROLES);

@Injectable()
export class UserMapper {
  toEntity(record: UserRecord): IUserData {
    return {
      id: record.id,
      name: record.name,
      email: record.email,
      role: this.toRole(record.role),
      status: record.status as IUserData['status'],
      origin: this.toOrigin(record.origin),
      createdBy: record.createdBy
        ? { id: record.createdBy.id, name: record.createdBy.name }
        : null,
      createdAt: record.createdAt,
      updatedAt: record.updatedAt,
    };
  }

  toCreate(data: ICreateUserData & { password: string }) {
    return {
      id: `user-${crypto.randomUUID()}`,
      name: data.name,
      email: data.email.toLowerCase(),
      password: data.password,
      role: this.toAssignableRole(data.role),
      status: 'invited',
      origin: UserOriginTypes.Admin,
    };
  }

  /** A stored origin; anything unknown reads as `admin`, the backfill's value. */
  toOrigin(origin: string | null | undefined): UserOriginTypes {
    return origin && VALID_ORIGINS.has(origin)
      ? (origin as UserOriginTypes)
      : UserOriginTypes.Admin;
  }

  /** Any valid enum member (Owner included — stored rows carry it), else User. */
  toRole(role: string | null | undefined): UserRoleTypes {
    return role && VALID_ROLES.has(role)
      ? (role as UserRoleTypes)
      : UserRoleTypes.User;
  }

  /** Only Admin/User can be written through create/update paths, else User. */
  toAssignableRole(role: string | null | undefined): UserRoleTypes {
    return role && ASSIGNABLE_ROLES.has(role)
      ? (role as UserRoleTypes)
      : UserRoleTypes.User;
  }
}
