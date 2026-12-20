import type {
  ILightragCallContext,
  ILightragPool,
  LightragRequestConfig,
} from './lightragHttp.client';

export interface IKnowledgeRoutingRow {
  migrationState: string;
  instanceState: string;
  instanceEndpoint: string | null;
}

/**
 * The one place that decides which endpoint a LightRAG call hits during and
 * after the transition off the shared pool:
 *
 * - migrated base ('done'): its own instance, for reads AND writes. Never
 *   falls back to the shared pool — a fallback would silently serve another
 *   era's content, which is the exact leak this feature removes. Instance
 *   down → disabled, so the failure is reported instead of papered over.
 * - unmigrated base: reads stay on the shared pool (it still holds the
 *   content); writes go to the base's own instance as soon as it is ready —
 *   that is how the migration re-ingests without flipping reads early.
 * - no context: shared/legacy endpoint (health checks).
 * - a context that names a base with no row: nowhere. It used to fall
 *   through to the shared pool, so an upload for a base deleted a moment
 *   earlier landed there under no base at all (RANCH-79).
 */
export function routeLightragConfig(
  shared: LightragRequestConfig,
  knowledge: IKnowledgeRoutingRow | null,
  ctx?: ILightragCallContext,
): LightragRequestConfig {
  if (!ctx) return shared;
  if (!knowledge) return { url: '', apiKey: shared.apiKey, enabled: false };

  const own =
    knowledge.instanceState === 'ready' && knowledge.instanceEndpoint
      ? knowledge.instanceEndpoint
      : null;

  if (knowledge.migrationState === 'done') {
    return {
      url: own ?? '',
      apiKey: shared.apiKey,
      enabled: shared.enabled && own !== null,
    };
  }
  if (ctx.intent === 'write' && own) {
    return { url: own, apiKey: shared.apiKey, enabled: shared.enabled };
  }
  return shared;
}

/**
 * Every pool that can still hold documents of the base: where a deletion
 * has to go (RANCH-79). Reads and writes each have one target, above; a
 * deletion has as many as there are copies.
 *
 * - no row: none. The caller says that no index answers for the base.
 * - moved ('done'): its own instance alone. The shared pool no longer
 *   answers for it.
 * - not moved: the shared pool, and its own instance as soon as one exists,
 *   whatever its state. An instance that exists and is not ready may hold
 *   what an earlier re-ingest put there and cannot be asked; it is returned
 *   disabled, so the deletion is refused and said, never reported done over
 *   a copy nobody looked for.
 */
export function poolsThatStillAnswer(
  shared: LightragRequestConfig,
  knowledge: IKnowledgeRoutingRow | null,
): ILightragPool[] {
  if (!knowledge) return [];
  const endpoint =
    knowledge.instanceState === 'ready' && knowledge.instanceEndpoint
      ? knowledge.instanceEndpoint
      : null;
  const moved = knowledge.migrationState === 'done';
  const own: ILightragPool = {
    pool: 'own',
    // The same rule as the write route above.
    takesWrites: moved || endpoint !== null,
    config: {
      url: endpoint ?? '',
      apiKey: shared.apiKey,
      enabled: shared.enabled && endpoint !== null,
    },
  };
  if (moved) return [own];
  const sharedPool: ILightragPool = {
    pool: 'shared',
    takesWrites: endpoint === null,
    config: shared,
  };
  return knowledge.instanceState === 'absent'
    ? [sharedPool]
    : [sharedPool, own];
}
