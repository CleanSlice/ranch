import type { TemplateAudienceTypes } from '#/agent/template/domain/template.types';
import type { ITemplateEntry } from './templateOffer';

/** One account's stored exceptions (RANCH-62). */
export interface ITemplateAccessState {
  /** The header's updatedAt; null when never edited. Also the version. */
  updatedAt: Date | null;
  entries: ITemplateEntry[];
}

export interface ITemplateRow {
  id: string;
  name: string;
  audience: TemplateAudienceTypes;
}

/** A template the account gets, and why. */
export interface IOfferedTemplateRow extends ITemplateRow {
  source: 'role' | 'added';
}

/** An exception, and whether it still changes anything. */
export interface IEntryRow extends ITemplateRow {
  needed: boolean;
}

/** One account's templates as the editor may see them (contracts/api.md). */
export interface ITemplateAccessView {
  followsRole: boolean;
  templates: IOfferedTemplateRow[];
  added: IEntryRow[];
  removed: IEntryRow[];
  version: string | null;
}

/** An agent the account owns, built from a template it is losing. */
export interface IOwnedAgentRow {
  id: string;
  name: string;
  templateId: string;
}

export interface ITemplateAccessChange {
  added: string[];
  removed: string[];
  version?: string | null;
  agents?: 'keep' | 'deny';
}

export const TemplateAccessErrorCodes = {
  NotEditable: 'ACCESS_NOT_EDITABLE',
  ListsOverlap: 'ACCESS_LISTS_OVERLAP',
  Changed: 'ACCESS_CHANGED',
  HasAgents: 'TEMPLATE_REMOVAL_HAS_AGENTS',
  NotFound: 'TEMPLATE_NOT_FOUND',
  UserNotFound: 'USER_NOT_FOUND',
} as const;

export type TemplateAccessErrorCodeTypes =
  (typeof TemplateAccessErrorCodes)[keyof typeof TemplateAccessErrorCodes];

export class TemplateAccessError extends Error {
  constructor(
    readonly code: TemplateAccessErrorCodeTypes,
    message: string,
    readonly agents?: IOwnedAgentRow[],
  ) {
    super(message);
  }
}
