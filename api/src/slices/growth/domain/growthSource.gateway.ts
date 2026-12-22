import type { IGrowthDay, IReferrer } from './growth.types';

/**
 * The three outside services the Growth page reads (research R1). The
 * collector sees only this interface; the specs drive it in memory.
 */

export type GrowthSourceErrorKind =
  | 'auth'
  | 'no_push'
  | 'no_token'
  | 'no_project'
  | 'project_key'
  | 'rate_limited'
  | 'unavailable';

/** What a source call failed with, in plain words. Never carries a body, a header or a token. */
export class GrowthSourceError extends Error {
  constructor(
    readonly kind: GrowthSourceErrorKind,
    readonly retryAt: Date | null = null,
  ) {
    super(GROWTH_SOURCE_ERRORS[kind]);
  }
}

export const GROWTH_SOURCE_ERRORS: Record<GrowthSourceErrorKind, string> = {
  auth: 'The token was refused.',
  no_token:
    'GitHub lists stargazers only to a signed-in caller: add a GitHub token (read access is enough).',
  project_key:
    'This is the project token (phc_…): it only sends events. Reading needs a personal API key (phx_…) with Query: read.',
  no_project:
    'The analytics project was not found: check the project id (the number after /project/ in its address).',
  no_push:
    'The token cannot read traffic: it needs push access to the repository.',
  rate_limited: 'Rate limited by the service; tried again at the next run.',
  unavailable: 'The service did not answer.',
};

export interface ISiteQuery {
  host: string;
  projectId: string;
  apiKey: string;
  siteHost: string;
  timeZone: string;
}

export abstract class IGrowthSourceGateway {
  /** When each current stargazer starred the repository, as ISO instants. */
  abstract stargazerDates(
    repo: string,
    token: string | null,
  ): Promise<string[]>;
  /** Daily views and unique visitors of the last 14 days, UTC dates. */
  abstract trafficViews(
    repo: string,
    token: string,
  ): Promise<{ date: string; views: number; uniques: number }[]>;
  /** The top referrers of the last 14 days, one total each. */
  abstract referrers(repo: string, token: string): Promise<IReferrer[]>;
  /** One `site` day per date from `from` to `to`, cut in the query's zone. */
  abstract siteDays(
    query: ISiteQuery,
    from: string,
    to: string,
  ): Promise<IGrowthDay[]>;
  /** Downloads per day from `from` to `to`. */
  abstract npmDays(
    pkg: string,
    from: string,
    to: string,
  ): Promise<{ date: string; downloads: number }[]>;
}
