import { isSecretSet } from '#/setup/writeOnly';
import { findSettingDefinition } from './settingCatalog';
import type { ISettingData } from './setting.types';

/** A setting as a route or a tool answers it. */
export interface ISettingAsRead extends Omit<ISettingData, 'value'> {
  /** The value; null when it is withheld (`secret`). */
  value: unknown;
  /** True when the value is withheld: a secret, or a key nobody filed. */
  secret: boolean;
  /** Whether a value is stored. */
  set: boolean;
}

/**
 * Whether the value of `group.name` may leave the API. Default-deny: only
 * a key the catalogue files as `secret: false`. A secret, and a key the
 * catalogue does not know (settings are free-form rows; production has
 * `anthropic_api_key` and `claude_code_oauth_token` nobody catalogued), is
 * withheld.
 */
export function settingIsShown(group: string, name: string): boolean {
  return findSettingDefinition(group, name)?.secret === false;
}

/**
 * A setting as it may leave the API, to anybody, the Owner included
 * (CLEAN-275): a withheld value is `null` with `secret: true`, and `set`
 * says whether one is stored. Every route answer and tool result that
 * carries a setting goes through this.
 */
export function settingAsRead(row: ISettingData): ISettingAsRead {
  const shown = settingIsShown(row.group, row.name);
  return {
    ...row,
    value: shown ? row.value : null,
    secret: !shown,
    set: isSecretSet(row.value),
  };
}
