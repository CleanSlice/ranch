import {
  internalHostRefusal,
  normalizeInternalHost,
} from '#/setup/outsideAddress/outsideAddress';
import type { IUpsertSettingData } from './setting.types';

/**
 * The internal host list (RANCH-79): `security.internal_hosts`, a JSON array
 * of host names or addresses, each optionally with a port.
 *
 * The outside-address rule (`setup/outsideAddress`) refuses every address
 * that is not public https. This list is its one stored exception: a host
 * named here is the installation's own (the API's in-cluster name that the
 * built-in tool servers point at, a tool server or a wiki on the private
 * network) and is called over http or https wherever it resolves.
 *
 * It is the Owner's to write (`ownerOnlySettings.ts`): whoever adds a host
 * decides which inside addresses the API calls, and the credentials stored
 * for them go there. It is seeded once, at the first start that finds no
 * row, from the environment and from rows the API itself owns
 * (`OutsideAddressService.seedInternalHosts`), and never from a setting a
 * person can write.
 *
 * An entry names one host: no scheme, no path, no wildcard, no range. That
 * is checked here, on the one function every writer of a setting calls
 * (`writeSettingBy`), so the route and both settings tools hold it alike.
 */
export const INTERNAL_HOSTS_GROUP = 'security';
export const INTERNAL_HOSTS_NAME = 'internal_hosts';
export const INTERNAL_HOSTS_KEY = `${INTERNAL_HOSTS_GROUP}.${INTERNAL_HOSTS_NAME}`;

/** The code of a write refused for its value. */
export const SETTING_VALUE_REFUSED = 'SETTING_VALUE_REFUSED';

/** What a settings tool answers as `reason` for such a write. */
export const SETTING_VALUE_REFUSED_REASON = 'value_refused';

/** More entries than this is a mistake, not a network. */
export const INTERNAL_HOSTS_MAX = 100;

const isInternalHosts = (group: unknown, name: unknown): boolean =>
  typeof group === 'string' &&
  typeof name === 'string' &&
  group.trim().toLowerCase() === INTERNAL_HOSTS_GROUP &&
  name.trim().toLowerCase() === INTERNAL_HOSTS_NAME;

/** The array a write carries: itself, or the JSON text of one. */
function listOf(data: IUpsertSettingData): unknown[] | null {
  let value: unknown = data.value;
  if (typeof value === 'string') {
    try {
      value = JSON.parse(value);
    } catch {
      return null;
    }
  }
  return Array.isArray(value) ? value : null;
}

/**
 * Why this value is not stored for this key, in words for the person who
 * sent it; null for a value that is, and for every key that asks nothing
 * of its value.
 */
export function settingValueRefusal(
  group: unknown,
  name: unknown,
  data: IUpsertSettingData | null,
): string | null {
  if (data === null || !isInternalHosts(group, name)) return null;
  const list = listOf(data);
  if (!list) {
    return (
      `«${INTERNAL_HOSTS_KEY}» is a list of hosts: send a JSON array such as ` +
      '["wiki.example.com", "10.0.0.7:9000"] with valueType "json".'
    );
  }
  if (list.length > INTERNAL_HOSTS_MAX) {
    return `«${INTERNAL_HOSTS_KEY}» holds at most ${INTERNAL_HOSTS_MAX} hosts.`;
  }
  for (const entry of list) {
    const refusal = internalHostRefusal(entry);
    if (refusal) return `«${INTERNAL_HOSTS_KEY}» was not saved. ${refusal}`;
  }
  return null;
}

/**
 * The value as it is stored: for the list, a JSON array in one spelling
 * (lower-case, trimmed, each host once, in the order given). Every other
 * key is stored as sent.
 */
export function settingValueAsStored(
  group: unknown,
  name: unknown,
  data: IUpsertSettingData,
): IUpsertSettingData {
  if (!isInternalHosts(group, name)) return data;
  const list = listOf(data) ?? [];
  const hosts: string[] = [];
  for (const entry of list) {
    const host = normalizeInternalHost(entry);
    if (host && !hosts.includes(host)) hosts.push(host);
  }
  return { valueType: 'json', value: hosts };
}
