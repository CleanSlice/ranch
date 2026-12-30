/**
 * The workspace files that hold an agent's stored secrets (RANCH-8, audit
 * §2). Secrets are write-only (CLEAN-275): they change through the Secrets
 * and Connections settings, which never echo a value, and no file surface may
 * hand one back or write one, whoever asks, the Owner included.
 *
 *   data/secrets/       the agent's and each person's secrets, tool-server
 *                       sign-ins (FileSecretGateway)
 *   data/channels/      a messaging bot's token (AgentChannelGateway)
 *   data/channels.json  the legacy channel settings, with a bot token
 *   browser-state/      people's browser cookies and storage (BrowserGateway)
 *
 * Paths are relative to `agents/<agentId>/`. Folders end in `/`.
 */
export const SECRET_STORE_PATHS = [
  'data/secrets/',
  'data/channels/',
  'data/channels.json',
  'browser-state/',
] as const;

/** What every file surface answers for a secret store. */
export const SECRET_STORE_REFUSAL =
  "This file holds stored secrets and is write-only. Change them in the agent's Secrets or Connections settings.";

/** The entry an export leaves in the archive when it skipped a secret store. */
export const SECRET_STORES_NOTE_PATH = 'SECRET_STORES_NOT_EXPORTED.txt';

export const SECRET_STORES_NOTE =
  "Stored secrets are write-only and are not exported: the agent's secrets, its\n" +
  'channel settings and saved browser sessions. Set them again on the target\n' +
  'agent through its Secrets and Connections settings.\n';

/**
 * A path as the rule compares it: percent-decoded once, `\` read as `/`,
 * empty and `.` segments dropped, a trailing `/` dropped, lower-cased. The
 * comparison is all it is for: S3 keys are case-sensitive, but a pod's file
 * system may not be, and `Data/Secrets/x.json` must not be a way round.
 * `..` is left in: the gateway refuses it on its own.
 */
export function normaliseWorkspacePath(path: string): string {
  let decoded = String(path ?? '');
  try {
    decoded = decodeURIComponent(decoded);
  } catch {
    // A stray `%` is a character like any other here.
  }
  return decoded
    .replace(/\\/g, '/')
    .split('/')
    .filter((segment) => segment !== '' && segment !== '.')
    .join('/')
    .toLowerCase();
}

/**
 * Whether `path` is a secret store or inside one, however it is spelled
 * (FR-012). `data/secrets` and `data/secrets/` are the folder itself.
 */
export function isSecretStorePath(path: string): boolean {
  const p = normaliseWorkspacePath(path);
  if (!p) return false;
  return SECRET_STORE_PATHS.some((store) =>
    store.endsWith('/')
      ? p === store.slice(0, -1) || p.startsWith(store)
      : p === store,
  );
}

/**
 * Whether a folder operation on `path` (delete a folder, export a
 * selection) could reach a secret store: the path is one, holds one (`data`,
 * the workspace root) or is inside one. Such an operation is not refused for
 * it; it goes object by object and leaves the secret stores alone.
 */
export function mayHoldSecretStore(path: string): boolean {
  const p = normaliseWorkspacePath(path);
  if (!p) return true;
  if (isSecretStorePath(p)) return true;
  return SECRET_STORE_PATHS.some((store) => store.startsWith(`${p}/`));
}
