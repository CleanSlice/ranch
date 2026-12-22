/**
 * The repository's star count on the landing (RANCH-14), in one place: where
 * it is asked, how the answer is read, how long it is kept, and the link the
 * count stands beside.
 *
 * Pure on purpose: no `fetch`, no `window`. The composable does the asking.
 */
import { REPO_URL } from '#common/utils/installSetup';

/** GitHub's public endpoint for a repository. No key: it is a public repo. */
export const REPO_API_URL = 'https://api.github.com/repos/CleanSlice/ranch';

/**
 * How long a count is reused. Unauthenticated calls to GitHub are limited to
 * 60 an hour per address, and a visitor who moves between the landing and
 * /install would otherwise ask on every page. An hour-old count is still true
 * enough for a number shown beside a button.
 */
export const STARS_CACHE_MS = 60 * 60 * 1000;

export const STARS_CACHE_KEY = 'ranch.githubStars';

/** Where on the site a link to the repository stands; it travels as `utm_medium`. */
export type RepoLinkPlace = 'hero' | 'header' | 'menu' | 'footer' | 'closing';

/**
 * The repository's address with the place the visitor came from, so the
 * repository's traffic page can tell the site's clicks apart (the strategy's
 * "how many visitors go on to GitHub").
 */
export function repoLink(place: RepoLinkPlace): string {
  return `${REPO_URL}?utm_source=site&utm_medium=${place}`;
}

/** Where "Docs" leads: the guides, as GitHub renders them. */
export const DOCS_URL = `${REPO_URL}/tree/main/docs/guides`;

/** The count out of GitHub's answer, or null when it is not a usable number. */
export function starCountFrom(payload: unknown): number | null {
  if (!payload || typeof payload !== 'object') return null;
  const count = (payload as { stargazers_count?: unknown }).stargazers_count;
  if (typeof count !== 'number' || !Number.isFinite(count) || count < 0) return null;
  return Math.floor(count);
}

interface ICachedStars {
  count: number;
  at: number;
}

/** A stored count that is still fresh, or null. Anything unreadable is null. */
export function readCachedStars(raw: string | null, now: number): number | null {
  if (!raw) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object') return null;
  const { count, at } = parsed as Partial<ICachedStars>;
  if (typeof count !== 'number' || typeof at !== 'number') return null;
  if (!Number.isFinite(count) || count < 0) return null;
  if (now - at >= STARS_CACHE_MS || now < at) return null;
  return Math.floor(count);
}

export function cachedStarsValue(count: number, now: number): string {
  const value: ICachedStars = { count, at: now };
  return JSON.stringify(value);
}
