import { Injectable } from '@nestjs/common';
import { OutsideAddressService } from '#/setup/outsideAddress';
import { isTimeZone } from '../domain/weeks';
import {
  GITHUB_CLICK_PLACES,
  type GithubClicks,
  type IGrowthDay,
  type IReferrer,
} from '../domain/growth.types';
import {
  GrowthSourceError,
  IGrowthSourceGateway,
  type ISiteQuery,
} from '../domain/growthSource.gateway';
import { addDays } from '../domain/weeks';

/**
 * GitHub, the site's analytics (PostHog) and npm, as the Growth collector
 * reads them (research R1, R3). Every call times out; every failure leaves
 * as a GrowthSourceError in plain words, never with a response body.
 */

const TIMEOUT_MS = 15_000;
/** 100 a page, so 20 000 stars. A repository past that needs another way of counting. */
const MAX_STAR_PAGES = 200;
const TOP_SOURCES = 10;
const GITHUB = 'https://api.github.com';
const NPM = 'https://api.npmjs.org';
const NPM_NAME = /^(@[a-z0-9-~][a-z0-9-._~]*\/)?[a-z0-9-~][a-z0-9-._~]*$/;

type Fetch = typeof fetch;

/**
 * A visit's source is typed by whoever sends the visit (`utm_source`), and it
 * reaches the agent's tool answer and the CSV: anything past a short name of
 * letters, digits and plain punctuation is counted as «(other)».
 */
const SOURCE_NAME = /^[\p{L}\p{N}][\p{L}\p{N} ._()-]{0,63}$/u;

export function sourceName(raw: unknown): string {
  const name = String(raw).trim();
  return SOURCE_NAME.test(name) || name === '(direct)' ? name : '(other)';
}

function retryAtOf(res: Response): Date | null {
  const reset = Number(res.headers.get('x-ratelimit-reset'));
  if (Number.isFinite(reset) && reset > 0) return new Date(reset * 1000);
  const after = Number(res.headers.get('retry-after'));
  return Number.isFinite(after) && after > 0
    ? new Date(Date.now() + after * 1000)
    : null;
}

function nextLink(res: Response): string | null {
  const link = res.headers.get('link') ?? '';
  return /<([^>]+)>;\s*rel="next"/.exec(link)?.[1] ?? null;
}

@Injectable()
export class GrowthSourcesGateway extends IGrowthSourceGateway {
  /**
   * `fetch` under the outside-address rule: the analytics host is typed in
   * a setting, and the analytics key goes to it. A field, so the spec can stub it.
   */
  http: Fetch;

  constructor(outside: OutsideAddressService) {
    super();
    this.http = outside.asFetch();
  }

  private async call(
    url: string,
    init: RequestInit,
    onForbidden: GrowthSourceError['kind'] = 'auth',
    onNotFound: GrowthSourceError['kind'] = onForbidden,
  ): Promise<Response> {
    let res: Response;
    try {
      res = await this.http(url, {
        ...init,
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch {
      throw new GrowthSourceError('unavailable');
    }
    if (res.ok) return res;
    if (
      res.status === 429 ||
      res.headers.get('x-ratelimit-remaining') === '0'
    ) {
      throw new GrowthSourceError('rate_limited', retryAtOf(res));
    }
    if (res.status === 401) throw new GrowthSourceError('auth');
    if (res.status === 403) throw new GrowthSourceError(onForbidden);
    if (res.status === 404) throw new GrowthSourceError(onNotFound);
    throw new GrowthSourceError('unavailable');
  }

  private githubHeaders(
    token: string | null,
    accept = 'application/vnd.github+json',
  ): HeadersInit {
    return {
      Accept: accept,
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'ranch-growth',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    };
  }

  async stargazerDates(repo: string, token: string | null): Promise<string[]> {
    // GitHub answers the dated list with 401 to an anonymous caller (RANCH-97).
    if (!token) throw new GrowthSourceError('no_token');
    const headers = this.githubHeaders(
      token,
      'application/vnd.github.star+json',
    );
    const dates: string[] = [];
    let url: string | null = `${GITHUB}/repos/${repo}/stargazers?per_page=100`;
    for (let page = 0; url && page < MAX_STAR_PAGES; page++) {
      const res = await this.call(url, { headers });
      const rows = (await res.json()) as { starred_at?: unknown }[];
      for (const r of rows)
        if (typeof r.starred_at === 'string') dates.push(r.starred_at);
      url = nextLink(res);
    }
    return dates;
  }

  async trafficViews(repo: string, token: string) {
    const res = await this.call(
      `${GITHUB}/repos/${repo}/traffic/views?per=day`,
      { headers: this.githubHeaders(token) },
      'no_push',
    );
    const body = (await res.json()) as {
      views?: { timestamp: string; count: number; uniques: number }[];
    };
    return (body.views ?? []).map((v) => ({
      date: v.timestamp.slice(0, 10),
      views: v.count,
      uniques: v.uniques,
    }));
  }

  async referrers(repo: string, token: string): Promise<IReferrer[]> {
    const res = await this.call(
      `${GITHUB}/repos/${repo}/traffic/popular/referrers`,
      { headers: this.githubHeaders(token) },
      'no_push',
    );
    const rows = (await res.json()) as IReferrer[];
    return rows.map((r) => ({
      referrer: String(r.referrer),
      count: Number(r.count),
      uniques: Number(r.uniques),
    }));
  }

  private async hogql(
    q: ISiteQuery,
    query: string,
    values: Record<string, string>,
  ): Promise<unknown[][]> {
    // The project token can only send events; say so before the service refuses it (RANCH-100).
    if (q.apiKey.startsWith('phc_')) throw new GrowthSourceError('project_key');
    const res = await this.call(
      `${q.host}/api/projects/${encodeURIComponent(q.projectId)}/query/`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${q.apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          query: {
            kind: 'HogQLQuery',
            query,
            values,
            filters: { filterTestAccounts: true },
          },
        }),
      },
      'auth',
      'no_project',
    );
    const body = (await res.json()) as { results?: unknown[][] };
    return body.results ?? [];
  }

  async siteDays(
    q: ISiteQuery,
    from: string,
    to: string,
  ): Promise<IGrowthDay[]> {
    // The zone is checked, then written into the query as a literal: HogQL
    // takes it as a constant only. Host and dates travel as placeholders.
    if (!isTimeZone(q.timeZone) || !/^[A-Za-z0-9_+\-/]+$/.test(q.timeZone)) {
      throw new GrowthSourceError('unavailable');
    }
    const day = `toDate(toTimeZone(timestamp, '${q.timeZone}'))`;
    // A day either side of the range: the zone shifts days against UTC.
    const values = {
      host: q.siteHost,
      from: addDays(from, -1),
      to: addDays(to, 2),
    };
    const window = `timestamp >= toDateTime({from}) AND timestamp < toDateTime({to}) AND properties.$host = {host} AND {filters}`;
    const clicks = GITHUB_CLICK_PLACES.map(
      (p) => `countIf(event = 'github_clicked' AND properties.place = '${p}')`,
    ).join(', ');
    const [counts, sources] = await Promise.all([
      this.hogql(
        q,
        `SELECT ${day} AS day, uniqIf(person_id, event = '$pageview'), ${clicks}, ` +
          `countIf(event = 'video_opened'), countIf(event = 'video_finished'), ` +
          `countIf(event = 'demo_question_sent'), countIf(event = 'install_prompt_copied') ` +
          `FROM events WHERE ${window} GROUP BY day ORDER BY day`,
        values,
      ),
      this.hogql(
        q,
        `SELECT ${day} AS day, coalesce(nullIf(properties.utm_source, ''), ` +
          `nullIf(nullIf(properties.$referring_domain, ''), '$direct'), '(direct)') AS source, ` +
          `uniq(person_id) AS visitors FROM events WHERE event = '$pageview' AND ${window} ` +
          `GROUP BY day, source ORDER BY day, visitors DESC`,
        values,
      ),
    ]);

    const byDay = new Map<string, IGrowthDay>();
    for (let d = from; d <= to; d = addDays(d, 1)) {
      byDay.set(d, {
        date: d,
        source: 'site',
        visitors: 0,
        githubClicks: Object.fromEntries(
          GITHUB_CLICK_PLACES.map((p) => [p, 0]),
        ) as GithubClicks,
        videoOpened: 0,
        videoFinished: 0,
        demoQuestions: 0,
        installCopied: 0,
        sources: [],
      });
    }
    for (const row of counts) {
      const target = byDay.get(String(row[0]).slice(0, 10));
      if (!target) continue;
      const n = row.slice(1).map(Number);
      target.visitors = n[0];
      target.githubClicks = Object.fromEntries(
        GITHUB_CLICK_PLACES.map((p, i) => [p, n[1 + i]]),
      ) as GithubClicks;
      const at = 1 + GITHUB_CLICK_PLACES.length;
      [
        target.videoOpened,
        target.videoFinished,
        target.demoQuestions,
        target.installCopied,
      ] = n.slice(at, at + 4);
    }
    for (const row of sources) {
      const target = byDay.get(String(row[0]).slice(0, 10));
      if (target?.sources && target.sources.length < TOP_SOURCES) {
        target.sources.push({
          name: sourceName(row[1]),
          visitors: Number(row[2]),
        });
      }
    }
    return [...byDay.values()];
  }

  async npmDays(pkg: string, from: string, to: string) {
    if (!NPM_NAME.test(pkg)) throw new GrowthSourceError('unavailable');
    const res = await this.call(`${NPM}/downloads/range/${from}:${to}/${pkg}`, {
      headers: { Accept: 'application/json' },
    });
    const body = (await res.json()) as {
      downloads?: { day: string; downloads: number }[];
    };
    return (body.downloads ?? []).map((d) => ({
      date: d.day,
      downloads: d.downloads,
    }));
  }
}
