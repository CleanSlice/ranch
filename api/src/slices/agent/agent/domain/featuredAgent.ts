/**
 * The landing page's demo agent (RANCH-53). Which agent the landing shows is
 * chosen, no longer "the newest public one": that rule let any new public
 * agent take the landing over without anybody deciding it.
 *
 * At most one agent is featured: a partial unique index holds it in the
 * database, and the gateway moves the flag from the old agent to the new one
 * in one transaction. Only a public agent can be featured, because the
 * landing talks to it without a token; making it private clears the flag.
 *
 * Pure rules, shared by `PUT /agents/:id` and the `set_landing_agent` tool.
 */

export type FeaturedRefusalCode =
  | 'FEATURED_NEEDS_PUBLIC'
  | 'FEATURED_HELD_ELSEWHERE';

export interface IFeaturedRefusal {
  code: FeaturedRefusalCode;
  message: string;
}

export const FEATURED_NEEDS_PUBLIC: IFeaturedRefusal = {
  code: 'FEATURED_NEEDS_PUBLIC',
  message:
    'Only a public agent can be the landing page’s demo agent: make it public first, or in the same save.',
};

export const FEATURED_HELD_ELSEWHERE: IFeaturedRefusal = {
  code: 'FEATURED_HELD_ELSEWHERE',
  message:
    'The landing page’s demo agent now is one you cannot manage, so you cannot replace it. Ask the Owner.',
};

/** The part of an agent record these rules read. */
export interface IFeaturedCandidate {
  id: string;
  isPublic: boolean;
  isFeatured: boolean;
}

/** Null when an agent public after the save may be featured by it. */
export function featuredRefusal(publicAfter: boolean): IFeaturedRefusal | null {
  return publicAfter ? null : FEATURED_NEEDS_PUBLIC;
}

/** The agent featured now other than `id`, the one a save for `id` replaces. */
export function featuredHolder<T extends IFeaturedCandidate>(
  agents: readonly T[],
  id: string,
): T | null {
  return agents.find((a) => a.isFeatured && a.id !== id) ?? null;
}

/**
 * The flag a save writes: unchanged (undefined) unless it names the flag, and
 * always off for an agent the save makes private.
 */
export function featuredAfter(change: {
  isPublic?: boolean;
  isFeatured?: boolean;
}): boolean | undefined {
  if (change.isPublic === false) return false;
  return change.isFeatured;
}
