// Which templates one User may build agents from (RANCH-62, specs/048
// Story 1-2): what the User role gives, adjusted for the account by two
// lists — templates added, templates taken away. Envelope-free; the data
// layer maps the API's DTOs onto these.

import type { TemplateAudienceTypes } from '#template/domain';

/** A template the account gets, and why. */
export interface IOfferedTemplate {
  id: string;
  name: string;
  audience: TemplateAudienceTypes;
  /** The User role gives it, or it was added for this account. */
  source: 'role' | 'added';
}

/** One exception of the account: a template added or taken away. */
export interface ITemplateEntry {
  id: string;
  name: string;
  audience: TemplateAudienceTypes;
  /** False when the exception no longer changes anything and may be cleared. */
  needed: boolean;
}

/** One account's templates, inside what the signed-in person can see. */
export interface ITemplateAccessData {
  userId: string;
  /** No exception inside the viewer's view. */
  followsRole: boolean;
  templates: IOfferedTemplate[];
  added: ITemplateEntry[];
  removed: ITemplateEntry[];
  /** Sent back with a change; a stale one is refused. null ⇒ never edited. */
  version: string | null;
}

/** What to do with the account's agents built from templates taken away. */
export type TemplateRemovalAgents = 'keep' | 'deny';

/** The whole desired state inside the viewer's view. */
export interface ISetTemplateAccessInput {
  added: string[];
  removed: string[];
  version: string | null;
  /** Only after the API asked, with `TemplateRemovalHasAgents`. */
  agents?: TemplateRemovalAgents;
}

/** An agent the account owns, built from a template being taken away. */
export interface ITemplateRemovalAgent {
  id: string;
  name: string;
  templateId: string;
}

export const TemplateAccessRefusalCodes = {
  NotEditable: 'ACCESS_NOT_EDITABLE',
  ListsOverlap: 'ACCESS_LISTS_OVERLAP',
  Changed: 'ACCESS_CHANGED',
  RemovalHasAgents: 'TEMPLATE_REMOVAL_HAS_AGENTS',
} as const;

/**
 * Taking templates away from an account that owns agents built from them.
 * The API saved nothing and named the agents; the save is sent again with
 * `agents: 'keep'` or `agents: 'deny'`.
 */
export class TemplateRemovalHasAgents extends Error {
  constructor(readonly agents: ITemplateRemovalAgent[]) {
    super('This account has agents built from the templates taken away.');
    this.name = 'TemplateRemovalHasAgents';
  }
}

/** A refusal from the API, in its own words. */
export class TemplateAccessRefusal extends Error {
  constructor(
    message: string,
    readonly code: string | null,
    readonly status: number | null,
  ) {
    super(message);
    this.name = 'TemplateAccessRefusal';
  }
}
