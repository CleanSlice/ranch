import type { IAgentData } from '#agent/domain';
import type { ITemplateData } from '#template/domain';
import {
  RancherCreateError,
  type IAssistantSettingDrift,
  type IRancherLlm,
  type IRancherStatus,
} from '../domain/rancher.types';

/**
 * Maps the Rancher status API onto the domain shape. The nested `template` /
 * `admin` are the same read-only structures the agent/template APIs return, so
 * they're presence-validated casts rather than re-mapped here.
 */
export class RancherMapper {
  toStatus(raw: unknown): IRancherStatus | null {
    if (!raw || typeof raw !== 'object') return null;
    const o = raw as Record<string, unknown>;
    return {
      hasLlm: o.hasLlm === true,
      hasS3: o.hasS3 === true,
      template: this.toTemplate(o.template),
      // An older API did not say `hasAdmin`; the agent itself says it then.
      hasAdmin: o.hasAdmin === true || (!!o.admin && typeof o.admin === 'object'),
      admin:
        o.admin && typeof o.admin === 'object' ? (o.admin as IAgentData) : null,
      local: o.local === true,
      rancherLlm: this.toLlm(o.rancherLlm),
      templateSeeded: o.templateSeeded === true,
    };
  }

  toLlm(raw: unknown): IRancherLlm | null {
    if (!raw || typeof raw !== 'object') return null;
    const o = raw as Record<string, unknown>;
    if (typeof o.id !== 'string' || !o.id) return null;
    return {
      id: o.id,
      provider: typeof o.provider === 'string' ? o.provider : '',
      model: typeof o.model === 'string' ? o.model : '',
      label: typeof o.label === 'string' && o.label ? o.label : null,
    };
  }

  /** `POST /rancher/agent`: the agent, or nothing when the body is not one. */
  toAgent(raw: unknown): IAgentData | null {
    if (!raw || typeof raw !== 'object') return null;
    return typeof (raw as { id?: unknown }).id === 'string'
      ? (raw as IAgentData)
      : null;
  }

  /** The refusal of `POST /rancher/agent`, wherever the body carries it. */
  toCreateError(raw: unknown): RancherCreateError {
    const o = (raw ?? {}) as Record<string, unknown>;
    const inner =
      o.message && typeof o.message === 'object'
        ? (o.message as Record<string, unknown>)
        : o;
    const message =
      typeof inner.message === 'string' && inner.message
        ? inner.message
        : 'The Rancher could not be created';
    return new RancherCreateError(
      typeof inner.code === 'string' ? inner.code : 'unknown',
      message,
      Array.isArray(inner.missing)
        ? inner.missing.filter((m): m is string => typeof m === 'string')
        : [],
    );
  }

  /** `GET /rancher/settings`: keys, what happened, who and when. */
  toDrift(raw: unknown): IAssistantSettingDrift[] {
    const rows = (raw as { drift?: unknown } | null)?.drift;
    if (!Array.isArray(rows)) return [];
    return rows.flatMap((row) => {
      const o = row as Record<string, unknown> | null;
      if (!o || typeof o.group !== 'string' || typeof o.name !== 'string') {
        return [];
      }
      return [
        {
          group: o.group,
          name: o.name,
          change: typeof o.change === 'string' ? o.change : 'changed',
          changedByName:
            typeof o.changedByName === 'string' ? o.changedByName : null,
          changedAt: typeof o.changedAt === 'string' ? o.changedAt : '',
          version: typeof o.version === 'string' ? o.version : '',
        },
      ];
    });
  }

  toApplied(raw: unknown): string[] {
    const keys = (raw as { applied?: unknown } | null)?.applied;
    return Array.isArray(keys)
      ? keys.filter((key): key is string => typeof key === 'string')
      : [];
  }

  toTemplate(raw: unknown): ITemplateData | null {
    return raw && typeof raw === 'object' ? (raw as ITemplateData) : null;
  }
}
