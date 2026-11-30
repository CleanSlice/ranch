/**
 * A stored secret is write-only, for everybody, the Owner included
 * (CLEAN-275).
 *
 * No route, tool, preview, export, log or error message returns a stored
 * secret's value or any part of it: no prefix or suffix, no length, no
 * hash. An answer says whether a value is set (`apiKeySet: true`) and, where
 * the row has it, when it last changed. A person who needs the value has
 * it where it came from (the provider's console, BotFather, the vault) and
 * replaces it here; the API keeps using the stored value for the work it
 * does itself (a pod's env, `MCP_SERVERS_B64`, its own clients).
 *
 * This file is the one place an answer passes a stored secret through. Each
 * slice names its secret fields and calls these; `writeOnly.census.spec.ts`
 * reads the slices and fails on a response DTO, a route or a tool that
 * could carry one of them past it, and on a secret-shaped name nobody filed.
 *
 * Until v0.3.122 CLEAN-271 withheld the secrets of the Ranch assistant's
 * ingredients from everybody but the Owner and sent the rest to any Admin.
 * That exception is gone: the rule has no viewer.
 */

/**
 * Every name under which the product stores a secret on a row it answers
 * about. A response DTO may not declare one of these (the census), and a
 * slice that stores a new kind of secret adds its field here.
 */
export const SECRET_FIELDS = [
  'apiKey',
  'authValue',
  'botToken',
  'webhookUrl',
  'token',
  'outboundToken',
  'password',
  'passwordHash',
  'secret',
  'clientSecret',
  'accessToken',
  'refreshToken',
  'keyHash',
  'cookies',
  'privateKey',
] as const;

/** Whether a stored value counts as set: anything but nothing or ''. */
export function isSecretSet(value: unknown): boolean {
  if (value === null || value === undefined) return false;
  if (typeof value === 'string') return value.length > 0;
  return true;
}

/** `<field>Set` for each secret field of a row. */
export type SecretFlags<K extends string> = { [P in K as `${P}Set`]: boolean };

/** A row as it may leave the API: each secret field replaced by `<field>Set`. */
export type WriteOnly<T, K extends keyof T & string> = Omit<T, K> &
  SecretFlags<K>;

/**
 * `row` without each of `fields`, and `<field>Set` for each, saying only
 * whether a value is stored.
 */
export function writeOnly<T extends object, K extends keyof T & string>(
  row: T,
  fields: readonly K[],
): WriteOnly<T, K> {
  const out = { ...row } as Record<string, unknown>;
  for (const field of fields) {
    out[`${field}Set`] = isSecretSet(out[field]);
    delete out[field];
  }
  return out as WriteOnly<T, K>;
}

// ── Writes ───────────────────────────────────────────────────

/**
 * What a write does with a secret field, the same on every form, route and
 * tool:
 *
 *   omitted or ''   keep the stored value. A form is never prefilled with
 *                   the secret, so an untouched field arrives empty, and
 *                   saving the rest of the form must not wipe it.
 *   null            clear it, where the field may be empty at all (a tool
 *                   server's credential). A required secret (a model
 *                   credential's key, a bot token) cannot be cleared: the
 *                   row is deleted instead.
 *   a string        replace it.
 */
export type SecretWriteTypes =
  | { kind: 'keep' }
  | { kind: 'clear' }
  | { kind: 'replace'; value: string };

export function secretWrite(value: unknown): SecretWriteTypes {
  if (value === undefined || value === '') return { kind: 'keep' };
  if (value === null) return { kind: 'clear' };
  return {
    kind: 'replace',
    value: typeof value === 'string' ? value : JSON.stringify(value),
  };
}

/**
 * `patch` as the store should take it: a secret field that keeps the stored
 * value is left out, so a partial update does not touch it. `null` (clear)
 * and a new value pass through.
 */
export function keepUnlessGiven<T extends object>(
  patch: T,
  fields: readonly (keyof T & string)[],
): T {
  const out = { ...patch };
  for (const field of fields) {
    if (secretWrite(out[field]).kind === 'keep') delete out[field];
  }
  return out;
}

// ── An agent pod's env ───────────────────────────────────────

/** One env var of a pod as a person or a tool reads it. */
export interface IEnvEntryAsRead {
  name: string;
  /** The value, or null when it is withheld. */
  value: string | null;
  /** True when the value is a secret, or a name nobody filed as shown. */
  withheld: boolean;
}

/**
 * `env` as it may leave the API. Default-deny: a value is shown only for a
 * name in `shown`; every other name, a credential or one added tomorrow, is
 * withheld. `rewrite` shows a value only after taking the secrets out of it
 * (the tool servers' list), and withholds it whole when it cannot.
 */
export function envAsRead(
  env: readonly { name: string; value: string }[],
  shown: ReadonlySet<string>,
  rewrite: Readonly<Record<string, (value: string) => string | null>> = {},
): IEnvEntryAsRead[] {
  return env.map(({ name, value }) => {
    const through = rewrite[name];
    if (through) {
      const safe = through(value);
      return safe === null
        ? { name, value: null, withheld: true }
        : { name, value: safe, withheld: false };
    }
    if (shown.has(name)) return { name, value, withheld: false };
    return { name, value: null, withheld: true };
  });
}

// ── The tool servers a pod is handed ─────────────────────────

/** What of one entry of `MCP_SERVERS_B64` may be shown. */
const RUNTIME_SERVER_SHOWN = [
  'id',
  'name',
  'transport',
  'url',
  'authType',
  'enabled',
] as const;

/**
 * `MCP_SERVERS_B64` without credentials: each server keeps its id, name,
 * address, transport, auth type and switch, and says `authValueSet`.
 * Anything else an entry carries (a credential, headers, a field added
 * later) is left out. A value that does not decode to a list is withheld
 * whole (null) rather than passed on unread.
 */
export function runtimeServersAsRead(encoded: string): string | null {
  let servers: unknown;
  try {
    servers = JSON.parse(Buffer.from(encoded, 'base64').toString('utf8'));
  } catch {
    return null;
  }
  if (!Array.isArray(servers)) return null;
  const safe = servers.map((entry: unknown) => {
    const server = (entry ?? {}) as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    for (const key of RUNTIME_SERVER_SHOWN) {
      if (key in server) out[key] = server[key];
    }
    out.authValueSet = isSecretSet(server.authValue);
    return out;
  });
  return Buffer.from(JSON.stringify(safe)).toString('base64');
}

// ── Text that may have carried one ───────────────────────────

/** What stands in a message where a secret was. */
export const WITHHELD_TEXT = '[withheld]';

/**
 * Credential shapes a provider echoes back in an error ("Incorrect API key
 * provided: sk-proj-…abcd"), masked or not: a part of a key is a part.
 */
const KEY_SHAPED =
  /\b(?:sk|pk|rk|ghp|gho|ghu|ghs|ghr|github_pat|xox[abposr]|AKIA|ASIA|AIza)[-_A-Za-z0-9*…]{6,}/g;

/**
 * `text` (an error from a provider, a log line) with every occurrence of
 * each of `secrets`, and anything shaped like a credential, replaced by
 * `[withheld]`.
 */
export function scrubSecrets(
  text: string,
  secrets: readonly (string | null | undefined)[] = [],
): string {
  let out = text;
  for (const secret of secrets) {
    // A secret too short to be told from ordinary words is left to the
    // shape below rather than blanking every "a" in the message.
    if (typeof secret !== 'string' || secret.length < 6) continue;
    out = out.split(secret).join(WITHHELD_TEXT);
  }
  return out.replace(KEY_SHAPED, WITHHELD_TEXT);
}

/**
 * `input` with every field named in `SECRET_FIELDS` left out, at any depth.
 * For a document the API did not shape itself (a template manifest from an
 * archive or a repository), where a secret could sit anywhere. `keep` names
 * fields the caller has already made safe.
 */
export function stripSecretsDeep<T>(input: T, keep: readonly string[] = []): T {
  const drop = new Set<string>(
    SECRET_FIELDS.filter((field) => !keep.includes(field)),
  );
  const walk = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(walk);
    if (value && typeof value === 'object' && !(value instanceof Date)) {
      const out: Record<string, unknown> = {};
      for (const [key, inner] of Object.entries(value)) {
        if (drop.has(key)) continue;
        out[key] = walk(inner);
      }
      return out;
    }
    return value;
  };
  return walk(input) as T;
}
