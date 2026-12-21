import { Injectable } from '@nestjs/common';
import { ISettingGateway } from '#/setting/domain';

/**
 * Where the Growth page collects from (RANCH-89, data-model.md "Settings").
 *
 * Read fresh for every collection and every page view: an admin who
 * connects a source in Settings sees it on the next refresh, without a
 * restart. The tokens are only ever handed to the source clients; nothing
 * that leaves the API carries them.
 */
export interface IGrowthConnections {
  /** Stars need only the repository; traffic also needs a token with push access. */
  github: { repo: string; token: string | null } | null;
  site: {
    host: string;
    projectId: string;
    apiKey: string;
    siteHost: string;
  } | null;
  npm: { pkg: string } | null;
  /** HH:MM in the goal's zone. */
  runAt: string;
  /** The repository and site host, for the page header. No token. */
  label: { repo: string | null; siteHost: string | null };
}

export const DEFAULT_RUN_AT = '00:40';
const REPO = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const CLOCK = /^([01]\d|2[0-3]):[0-5]\d$/;

function text(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : null;
}

/**
 * The project id, or the one in a pasted analytics address: in
 * `…/project/1/dashboard/9` the project is 1, the 9 is a dashboard (RANCH-99).
 */
export function projectIdOf(raw: string | null): string | null {
  if (!raw) return null;
  const fromAddress = /\/project\/(\d+)(?:[/?#]|$)/.exec(raw)?.[1];
  if (fromAddress) return fromAddress;
  return /^\d+$/.test(raw) ? raw : null;
}

/**
 * The analytics server: the scheme and host of whatever address was pasted,
 * so a dashboard link works too (RANCH-100).
 * shortcut: drops any path, so a server published under a sub-path is not
 * supported; keep the path if one ever is.
 */
export function analyticsOriginOf(raw: string | null): string | null {
  if (!raw || !/^https?:\/\//i.test(raw)) return null;
  try {
    return new URL(raw).origin;
  } catch {
    return null;
  }
}

/** The site's host as the analytics keeps it in `$host`: no scheme, no path. */
export function siteHostOf(raw: string | null): string | null {
  if (!raw) return null;
  const host = raw
    .replace(/^[a-z][a-z0-9+.-]*:\/\//i, '')
    .split(/[/?#]/)[0]
    .toLowerCase();
  return host || null;
}

/** Pure: the connections out of the stored values. Separate for the spec. */
export function connectionsOf(
  growth: Record<string, unknown>,
  githubPat: unknown,
): IGrowthConnections {
  const repo = text(growth.github_repo);
  const validRepo = repo && REPO.test(repo) ? repo : null;
  const token = text(growth.github_token) ?? text(githubPat);
  const host = analyticsOriginOf(text(growth.posthog_host));
  const projectId = projectIdOf(text(growth.posthog_project_id));
  const apiKey = text(growth.posthog_api_key);
  const siteHost = siteHostOf(text(growth.site_host));
  const pkg = text(growth.npm_package);
  const runAt = text(growth.run_at);
  return {
    github: validRepo ? { repo: validRepo, token } : null,
    site:
      host && projectId && apiKey && siteHost
        ? { host, projectId, apiKey, siteHost }
        : null,
    npm: pkg ? { pkg } : null,
    runAt: runAt && CLOCK.test(runAt) ? runAt : DEFAULT_RUN_AT,
    label: { repo: validRepo, siteHost },
  };
}

@Injectable()
export class GrowthSettings {
  constructor(private readonly settings: ISettingGateway) {}

  async read(): Promise<IGrowthConnections> {
    const [rows, pat] = await Promise.all([
      this.settings.findByGroup('growth'),
      this.settings.findByKey('integrations', 'github_pat'),
    ]);
    const growth = Object.fromEntries(rows.map((r) => [r.name, r.value]));
    return connectionsOf(growth, pat?.value);
  }
}
