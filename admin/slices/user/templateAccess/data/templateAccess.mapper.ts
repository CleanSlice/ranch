import type { TemplateAudienceTypes } from '#template/domain';
import type {
  IOfferedTemplate,
  ISetTemplateAccessInput,
  ITemplateAccessData,
  ITemplateEntry,
  ITemplateRemovalAgent,
} from '../domain/templateAccess.types';

const AUDIENCES = new Set<string>(['private', 'admins', 'users']);

const record = (raw: unknown): Record<string, unknown> | null =>
  raw && typeof raw === 'object' && !Array.isArray(raw)
    ? (raw as Record<string, unknown>)
    : null;

const text = (raw: unknown): string => (typeof raw === 'string' ? raw : '');

const id = (raw: unknown): string | null =>
  typeof raw === 'string' && raw !== '' ? raw : null;

/**
 * Maps the template access API onto domain shapes, strictly.
 *
 * An answer without its three lists is not an answer: null, and the gateway
 * says it could not be read. A row without an id is dropped. An audience
 * this console does not know reads as Private, the narrowest; an exception
 * whose `needed` cannot be read counts as needed, so nothing is offered for
 * clearing that might still change what the person gets.
 */
export class TemplateAccessMapper {
  toAccess(userId: string, raw: unknown): ITemplateAccessData | null {
    const o = record(raw);
    if (!o || !userId) return null;
    if (!Array.isArray(o.templates) || !Array.isArray(o.added) || !Array.isArray(o.removed)) {
      return null;
    }
    return {
      userId,
      followsRole: o.followsRole === true,
      templates: o.templates
        .map((item) => this.toOffered(item))
        .filter((item): item is IOfferedTemplate => item !== null),
      added: this.toEntries(o.added),
      removed: this.toEntries(o.removed),
      version: typeof o.version === 'string' && o.version ? o.version : null,
    };
  }

  /** The agents a 409 `TEMPLATE_REMOVAL_HAS_AGENTS` names. */
  toRemovalAgents(raw: unknown): ITemplateRemovalAgent[] {
    if (!Array.isArray(raw)) return [];
    const out: ITemplateRemovalAgent[] = [];
    for (const item of raw) {
      const o = record(item);
      const agentId = id(o?.id);
      if (!o || !agentId) continue;
      out.push({ id: agentId, name: text(o.name) || agentId, templateId: text(o.templateId) });
    }
    return out;
  }

  /** The body of a save: the whole desired state, never the same id twice. */
  toSetDto(input: ISetTemplateAccessInput) {
    return {
      added: [...new Set(input.added)],
      removed: [...new Set(input.removed)],
      version: input.version,
      ...(input.agents ? { agents: input.agents } : {}),
    };
  }

  private toOffered(raw: unknown): IOfferedTemplate | null {
    const o = record(raw);
    const templateId = id(o?.id);
    if (!o || !templateId) return null;
    return {
      id: templateId,
      name: text(o.name) || templateId,
      audience: this.toAudience(o.audience),
      source: o.source === 'added' ? 'added' : 'role',
    };
  }

  private toEntries(raw: unknown[]): ITemplateEntry[] {
    const out: ITemplateEntry[] = [];
    for (const item of raw) {
      const o = record(item);
      const templateId = id(o?.id);
      if (!o || !templateId) continue;
      out.push({
        id: templateId,
        name: text(o.name) || templateId,
        audience: this.toAudience(o.audience),
        needed: o.needed !== false,
      });
    }
    return out;
  }

  private toAudience(raw: unknown): TemplateAudienceTypes {
    return typeof raw === 'string' && AUDIENCES.has(raw)
      ? (raw as TemplateAudienceTypes)
      : 'private';
  }
}
