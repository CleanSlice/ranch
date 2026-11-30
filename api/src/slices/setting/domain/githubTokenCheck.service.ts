import { Injectable } from '@nestjs/common';
import { scrubSecrets } from '#/setup/writeOnly';
import { ISettingGateway } from './setting.gateway';
import { readingSettingsAsShown } from './settingScope';

/** What the check found out about the stored GitHub token. */
export interface IGithubTokenCheck {
  ok: boolean;
  /** GitHub's HTTP status; 0 when no request was made or it failed. */
  status: number;
  login: string | null;
  name: string | null;
  type: string | null;
  /** Classic tokens list their scopes; fine-grained ones list none. */
  scopes: string[];
  rateLimit: { remaining: number; limit: number; resetAt: string } | null;
  /** Whether `integrations.github_username` names the token's account. */
  usernameMatches: boolean | null;
  error: string | null;
}

const TIMEOUT_MS = 10_000;

/**
 * Checks the stored `integrations.github_pat` against GitHub (CLEAN-275).
 *
 * The console did this in the browser with the token it had read from
 * `GET /settings`. A stored secret is write-only now, so the browser no
 * longer has it: the API asks GitHub with the stored token and answers what
 * GitHub said about the account, never the token or any part of it.
 */
@Injectable()
export class GithubTokenCheckService {
  constructor(private readonly settings: ISettingGateway) {}

  async check(): Promise<IGithubTokenCheck> {
    const [pat, username] = await readingSettingsAsShown(() =>
      Promise.all([
        this.settings.findByKey('integrations', 'github_pat'),
        this.settings.findByKey('integrations', 'github_username'),
      ]),
    );
    const token = typeof pat?.value === 'string' ? pat.value.trim() : '';
    const expected =
      typeof username?.value === 'string' ? username.value.trim() : '';
    const empty: IGithubTokenCheck = {
      ok: false,
      status: 0,
      login: null,
      name: null,
      type: null,
      scopes: [],
      rateLimit: null,
      usernameMatches: null,
      error: null,
    };
    if (!token) {
      return { ...empty, error: 'No GitHub token is saved yet.' };
    }
    try {
      const res = await fetch('https://api.github.com/user', {
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/vnd.github+json',
          'X-GitHub-Api-Version': '2022-11-28',
        },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      const limit = Number(res.headers.get('x-ratelimit-limit') ?? '0');
      const rateLimit = limit
        ? {
            limit,
            remaining: Number(res.headers.get('x-ratelimit-remaining') ?? '0'),
            resetAt: new Date(
              Number(res.headers.get('x-ratelimit-reset') ?? '0') * 1000,
            ).toISOString(),
          }
        : null;
      const scopes = (res.headers.get('x-oauth-scopes') ?? '')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      const body = (await res.json().catch(() => ({}))) as {
        login?: string;
        name?: string | null;
        type?: string;
        message?: string;
      };
      if (!res.ok) {
        return {
          ...empty,
          status: res.status,
          rateLimit,
          error: scrubSecrets(body.message ?? `HTTP ${res.status}`, [token]),
        };
      }
      const login = body.login ?? null;
      return {
        ok: true,
        status: res.status,
        login,
        name: body.name ?? null,
        type: body.type ?? null,
        scopes,
        rateLimit,
        usernameMatches:
          expected && login
            ? expected.toLowerCase() === login.toLowerCase()
            : null,
        error: null,
      };
    } catch (err) {
      return {
        ...empty,
        error: scrubSecrets(err instanceof Error ? err.message : String(err), [
          token,
        ]),
      };
    }
  }
}
