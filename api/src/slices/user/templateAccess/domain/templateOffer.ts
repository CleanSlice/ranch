/**
 * Which templates a User gets (RANCH-62, specs/048 FR-001): the templates
 * with the Users audience (RANCH-61), plus the ones added for them, minus the
 * ones taken away from them. Pure, so the service, the tools and the specs
 * read one definition.
 */
export type TemplateEntryListTypes = 'added' | 'removed';

export interface ITemplateEntry {
  templateId: string;
  list: TemplateEntryListTypes;
}

export function isTemplateEntryList(v: unknown): v is TemplateEntryListTypes {
  return v === 'added' || v === 'removed';
}

/** The ids a User gets, from the role's ids and the account's entries. */
export function offeredIds(
  roleIds: Iterable<string>,
  entries: readonly ITemplateEntry[],
): Set<string> {
  const out = new Set(roleIds);
  for (const e of entries) {
    if (e.list === 'added') out.add(e.templateId);
  }
  for (const e of entries) {
    if (e.list === 'removed') out.delete(e.templateId);
  }
  return out;
}

/**
 * Whether an entry still changes anything: an added template the role gives
 * anyway, or a taken-away one the role does not give, no longer does
 * (spec Story 1, scenario 5). The editor may clear it.
 */
export function entryNeeded(
  entry: ITemplateEntry,
  givenByRole: boolean,
): boolean {
  return entry.list === 'added' ? !givenByRole : givenByRole;
}
