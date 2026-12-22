import type { TemplateAudienceTypes } from '#template/domain';
import type { ITemplateAccessData } from '../domain/templateAccess.types';

/**
 * What the editor has chosen and not saved: the two lists as they would be
 * sent. Starts as the record's own lists.
 */
export interface ITemplateDraft {
  added: string[];
  removed: string[];
}

/** A template the account gets, as the editor shows it. */
export interface IGetsRow {
  id: string;
  name: string;
  audience: TemplateAudienceTypes;
  source: 'role' | 'added';
  /** Not saved yet. */
  pending: boolean;
  /** Added for the account although the role gives it now: clearable. */
  unneeded: boolean;
}

/** A template taken away from the account, as the editor shows it. */
export interface ITakenRow {
  id: string;
  name: string;
  audience: TemplateAudienceTypes;
  pending: boolean;
  /** Taken away although the role no longer gives it: clearable. */
  unneeded: boolean;
}

export type KnownTemplate = (id: string) => { name: string; audience: TemplateAudienceTypes } | undefined;

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export function templateDraftOf(access: ITemplateAccessData): ITemplateDraft {
  return {
    added: access.added.map((e) => e.id),
    removed: access.removed.map((e) => e.id),
  };
}

/** Whether the User role gives the account this template, as last read. */
export function roleGivesTemplate(access: ITemplateAccessData, id: string): boolean {
  if (access.templates.some((t) => t.id === id && t.source === 'role')) return true;
  if (access.removed.some((e) => e.id === id && e.needed)) return true;
  return access.added.some((e) => e.id === id && !e.needed);
}

const without = (list: string[], id: string) => list.filter((x) => x !== id);
const withId = (list: string[], id: string) => (list.includes(id) ? list : [...list, id]);

/** Take a template the role gives away from the account. */
export function takeTemplateAway(access: ITemplateAccessData, draft: ITemplateDraft, id: string): ITemplateDraft {
  return {
    added: without(draft.added, id),
    removed: roleGivesTemplate(access, id) ? withId(draft.removed, id) : draft.removed,
  };
}

/** Give the account a template: an exception only where the role does not. */
export function addTemplate(access: ITemplateAccessData, draft: ITemplateDraft, id: string): ITemplateDraft {
  return {
    added: roleGivesTemplate(access, id) ? without(draft.added, id) : withId(draft.added, id),
    removed: without(draft.removed, id),
  };
}

export function clearAddedTemplate(draft: ITemplateDraft, id: string): ITemplateDraft {
  return { ...draft, added: without(draft.added, id) };
}

export function clearRemovedTemplate(draft: ITemplateDraft, id: string): ITemplateDraft {
  return { ...draft, removed: without(draft.removed, id) };
}

const sameSet = (a: string[], b: string[]) =>
  a.length === b.length && a.every((x) => b.includes(x));

export function isTemplateDraftDirty(access: ITemplateAccessData, draft: ITemplateDraft): boolean {
  const saved = templateDraftOf(access);
  return !sameSet(saved.added, draft.added) || !sameSet(saved.removed, draft.removed);
}

/** The rows of both lists, as the draft would leave them. */
export function templateRowsOf(
  access: ITemplateAccessData,
  draft: ITemplateDraft,
  known: KnownTemplate,
): { gets: IGetsRow[]; taken: ITakenRow[] } {
  const gets: IGetsRow[] = [];
  for (const t of access.templates) {
    if (draft.removed.includes(t.id)) continue;
    if (t.source === 'added' && !draft.added.includes(t.id)) continue;
    const entry = access.added.find((e) => e.id === t.id);
    gets.push({
      id: t.id,
      name: t.name,
      audience: t.audience,
      source: t.source,
      pending: false,
      unneeded: !!entry && !entry.needed && draft.added.includes(t.id),
    });
  }
  for (const id of draft.added) {
    if (gets.some((r) => r.id === id)) continue;
    const entry = access.added.find((e) => e.id === id);
    const found = entry ?? known(id);
    gets.push({
      id,
      name: found?.name ?? id,
      audience: found?.audience ?? 'private',
      source: 'added',
      pending: !entry,
      unneeded: false,
    });
  }
  for (const e of access.removed) {
    if (draft.removed.includes(e.id) || !e.needed) continue;
    if (gets.some((r) => r.id === e.id)) continue;
    gets.push({ id: e.id, name: e.name, audience: e.audience, source: 'role', pending: true, unneeded: false });
  }

  const taken: ITakenRow[] = [];
  for (const e of access.removed) {
    if (!draft.removed.includes(e.id)) continue;
    taken.push({ id: e.id, name: e.name, audience: e.audience, pending: false, unneeded: !e.needed });
  }
  for (const id of draft.removed) {
    if (taken.some((r) => r.id === id)) continue;
    const found = access.templates.find((t) => t.id === id) ?? known(id);
    taken.push({
      id,
      name: found?.name ?? id,
      audience: found?.audience ?? 'private',
      pending: true,
      unneeded: false,
    });
  }
  return { gets, taken };
}

/** The card's first line: "Follows the User role" or "N exceptions". */
export function templateExceptionsLine(access: ITemplateAccessData): string {
  const n = access.added.length + access.removed.length;
  if (access.followsRole || n === 0) return 'Follows the User role';
  return plural(n, 'exception', 'exceptions');
}

/** The card's second line: "N templates". */
export function templateCountLine(access: ITemplateAccessData): string {
  return plural(access.templates.length, 'template', 'templates');
}
