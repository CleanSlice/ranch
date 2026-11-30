import type {
  IGithubTokenCheck,
  ISettingData,
  SettingValueTypes,
} from '../domain/setting.types';

function str(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function nullableStr(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}

function num(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

/** Maps the settings API onto domain shapes; reads defensively. */
export class SettingMapper {
  toList(raw: unknown): ISettingData[] {
    if (!Array.isArray(raw)) return [];
    return raw
      .map((item) => this.toEntity(item))
      .filter((s): s is ISettingData => s !== null);
  }

  toEntity(raw: unknown): ISettingData | null {
    if (!raw || typeof raw !== 'object') return null;
    const o = raw as Record<string, unknown>;
    if (typeof o.id !== 'string') return null;
    return {
      id: o.id,
      group: str(o.group),
      name: str(o.name),
      valueType: o.valueType === 'json' ? 'json' : 'string',
      // A withheld value never reaches a page, whatever a row says (CLEAN-275).
      value: o.secret === true ? null : o.value,
      secret: o.secret === true,
      set:
        typeof o.set === 'boolean'
          ? o.set
          : o.value !== null && o.value !== undefined && o.value !== '',
      updatedAt: str(o.updatedAt),
    };
  }

  toGithubCheck(raw: unknown): IGithubTokenCheck {
    const o =
      raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
    const rl =
      o.rateLimit && typeof o.rateLimit === 'object'
        ? (o.rateLimit as Record<string, unknown>)
        : null;
    return {
      ok: o.ok === true,
      status: num(o.status),
      login: nullableStr(o.login),
      name: nullableStr(o.name),
      type: nullableStr(o.type),
      scopes: Array.isArray(o.scopes)
        ? o.scopes.filter((s): s is string => typeof s === 'string')
        : [],
      rateLimit: rl
        ? { remaining: num(rl.remaining), limit: num(rl.limit), resetAt: str(rl.resetAt) }
        : null,
      usernameMatches:
        typeof o.usernameMatches === 'boolean' ? o.usernameMatches : null,
      error: nullableStr(o.error),
    };
  }

  // Type-only helper: the domain's `value: unknown` doesn't satisfy the DTO's
  // `{ [key: string]: unknown }`, so cast at the boundary.
  toValueDto<T>(value: unknown): T {
    return value as T;
  }

  toValueTypeDto(valueType: SettingValueTypes): SettingValueTypes {
    return valueType;
  }
}
