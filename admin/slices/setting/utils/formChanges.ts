// What a save of a settings form would send (RANCH-31).
//
// Pure on purpose: no Vue, no store. The form used to build this list inline,
// await it, and then say "Saved at …" whether the list held anything or not:
// Save on an untouched form reported a save that sent nothing. The form now
// asks this function first. An empty answer means there is nothing to save:
// the button is off and nothing claims to have been saved.

export interface IFormField {
  group: string;
  name: string;
  /** A write-only setting: empty keeps what is stored, typed replaces it. */
  secret: boolean;
}

export interface IFormWrite {
  group: string;
  name: string;
  value: string;
}

export const formKey = (group: string, name: string): string =>
  `${group}.${name}`;

/**
 * `stored` holds the plain values the server returned, by `group.name`; a
 * setting that does not exist is absent and counts as the empty string.
 * `typed` holds what the fields show now.
 */
export function formChanges(
  fields: IFormField[],
  stored: Record<string, string | undefined>,
  typed: Record<string, string | undefined>,
): IFormWrite[] {
  const writes: IFormWrite[] = [];
  for (const field of fields) {
    const key = formKey(field.group, field.name);
    const next = typed[key] ?? '';
    if (field.secret) {
      if (next.trim()) {
        writes.push({ group: field.group, name: field.name, value: next });
      }
      continue;
    }
    if (next !== (stored[key] ?? '')) {
      writes.push({ group: field.group, name: field.name, value: next });
    }
  }
  return writes;
}
