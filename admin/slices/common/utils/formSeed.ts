/**
 * When a form takes its values from a record (RANCH-40).
 *
 * A form is on screen before its record has arrived, and the record may
 * arrive again behind it (a refresh). Two rules keep that from costing the
 * operator what they typed:
 *
 *  - a form is filled once per record, and again only for another record or
 *    after a save (`createFormSeed`);
 *  - a field the operator has already changed is never written over
 *    (`seedValues`).
 *
 * No Vue here, so both are tested without mounting anything.
 */
export interface IFormSeed<Id> {
  /** Whether the form should take its values from the record with this identity. */
  shouldSeed(identity: Id): boolean;
  markSeeded(identity: Id): void;
  /** After a save: the next record, even the same one, fills the form. */
  reset(): void;
}

export function createFormSeed<Id>(): IFormSeed<Id> {
  let seeded = false;
  let seededFor: Id | undefined;
  return {
    shouldSeed: (identity) => !seeded || seededFor !== identity,
    markSeeded: (identity) => {
      seeded = true;
      seededFor = identity;
    },
    reset: () => {
      seeded = false;
      seededFor = undefined;
    },
  };
}

/**
 * The values a form should hold once a record has arrived: the incoming value
 * for every field still as the form first drew it, and the operator's own for
 * every field they changed meanwhile. Returns a new object.
 */
export function seedValues(
  current: Readonly<Record<string, string>>,
  initial: Readonly<Record<string, string>>,
  incoming: Readonly<Record<string, string | undefined>>,
): Record<string, string> {
  const next: Record<string, string> = { ...current };
  for (const key of Object.keys(current)) {
    const value = incoming[key];
    if (value === undefined) continue;
    if (current[key] !== initial[key]) continue;
    next[key] = value;
  }
  return next;
}
