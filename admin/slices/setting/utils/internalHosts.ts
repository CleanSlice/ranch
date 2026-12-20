// The internal host list, as the Internal hosts page shows and sends it
// (RANCH-79).
//
// The API calls addresses people give it (a knowledge page, a tool server, an
// outside agent's card, a template repository) only when they are public
// https addresses. This list is the exception: hosts inside the
// installation's network that it may call all the same. The rule, and what
// counts as a host, live in the API
// (`api/src/slices/setting/domain/internalHostsSetting.ts`); a refused entry
// comes back as a sentence and is shown as received.
//
// Kept free of imports so the test can load it without Nuxt.

export const INTERNAL_HOSTS_GROUP = 'security';
export const INTERNAL_HOSTS_NAME = 'internal_hosts';

/** The field as the list a save sends: one entry per line, comma or space. */
export function internalHostsOf(text: string): string[] {
  const hosts: string[] = [];
  const seen = new Set<string>();
  for (const part of text.split(/[\s,]+/)) {
    const host = part.trim();
    if (!host) continue;
    const key = host.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    hosts.push(host);
  }
  return hosts;
}

/** The stored list as the field shows it: one host a line. */
export function internalHostsText(value: unknown): string {
  let list: unknown = value;
  if (typeof list === 'string') {
    try {
      list = JSON.parse(list);
    } catch {
      return '';
    }
  }
  if (!Array.isArray(list)) return '';
  return list.filter((entry): entry is string => typeof entry === 'string').join('\n');
}
