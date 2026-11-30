// Domain types for platform settings.

export type SettingValueTypes = 'string' | 'json';

export interface ISettingData {
  id: string;
  group: string;
  name: string;
  valueType: SettingValueTypes;
  /** The value; null when it is withheld (`secret`). */
  value: unknown;
  /**
   * The value is withheld: a secret (or a key the catalogue does not know).
   * It is written, never read back, by anybody (CLEAN-275).
   */
  secret: boolean;
  /** Whether a value is stored. */
  set: boolean;
  updatedAt: string;
}

/** What GitHub says about the stored PAT, asked by the API (the console never holds it). */
export interface IGithubTokenCheck {
  ok: boolean;
  /** GitHub's HTTP status; 0 when no request was made. */
  status: number;
  login: string | null;
  name: string | null;
  type: string | null;
  /** Classic tokens list their scopes; fine-grained ones none. */
  scopes: string[];
  rateLimit: { remaining: number; limit: number; resetAt: string } | null;
  /** Whether integrations.github_username names the token's account; null when either is unknown. */
  usernameMatches: boolean | null;
  error: string | null;
}
