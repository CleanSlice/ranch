import { BadRequestException } from '@nestjs/common';
import { normaliseWorkspacePath } from './secretStorePaths';

/**
 * Path rules every import shares (CLEAN-112 archives, CLEAN-192 selected
 * files): one place, so the archive validator, the selected-files resolver
 * and the tool refuse exactly the same things.
 */

/**
 * Prefixes the runtime owns at run time (chat transcripts, session state).
 * An import skips them unless the operator opts in — restoring a session
 * file from another agent is almost never what "load these files" means.
 */
export const RUNTIME_OWNED_PREFIXES = ['sessions/', 'data/sessions/'];

export function isRuntimeOwned(path: string): boolean {
  return RUNTIME_OWNED_PREFIXES.some((p) => path.startsWith(p));
}

/**
 * Whether `path` is a conversation transcript or the folder of them,
 * however it is spelled (RANCH-79). The same folders as above, compared the
 * way the secret stores are: `isRuntimeOwned` is asked about paths an
 * archive was already normalised to, this one about a path a caller typed.
 *
 * A transcript holds what other people said to the agent. It is closed to
 * some callers and not to all, so the file tools ask here, where the caller
 * is known; `WorkspaceFiles`, which refuses for everybody, does not.
 */
export function isTranscriptPath(path: string): boolean {
  const p = normaliseWorkspacePath(path);
  if (!p) return false;
  return RUNTIME_OWNED_PREFIXES.some(
    (folder) => p === folder.slice(0, -1) || p.startsWith(folder),
  );
}

/**
 * Whether a folder operation on `path` (a recursive delete) could reach a
 * transcript: the path is one, is inside the folder of them, or holds that
 * folder (`data`, the workspace root).
 */
export function mayHoldTranscripts(path: string): boolean {
  const p = normaliseWorkspacePath(path);
  if (!p) return true;
  if (isTranscriptPath(p)) return true;
  return RUNTIME_OWNED_PREFIXES.some((folder) => folder.startsWith(`${p}/`));
}

/**
 * The agent's store of who is let in: the people it answers and its rule of
 * who it answers (RANCH-126). The agent's runtime keeps it; in Ranch it is
 * an operator's file. Like a transcript it is closed to some callers and not
 * to all, so the file tools ask here and then ask who the call is made for;
 * an import leaves it out for everybody.
 */
export const ACCESS_STORE_PATH = 'data/access.json';

/** Whether `path` is that file, however it is spelled. */
export function isAccessStorePath(path: string): boolean {
  return normaliseWorkspacePath(path) === ACCESS_STORE_PATH;
}

/**
 * Whether a folder operation on `path` (a recursive delete) could reach the
 * store: the path is the file, or a folder that holds it (`data`, the
 * workspace root).
 */
export function mayHoldAccessStore(path: string): boolean {
  const p = normaliseWorkspacePath(path);
  return !p || p === ACCESS_STORE_PATH || ACCESS_STORE_PATH.startsWith(`${p}/`);
}

/**
 * Normalise separators and refuse anything that could leave the workspace.
 * `label` prefixes the refusal so the message says what was being checked
 * (`archive`, `targetFolder`, `target`).
 */
export function safeEntryPath(entryPath: string, label = 'archive'): string {
  const norm = entryPath.replace(/\\/g, '/');
  if (norm.includes('\0')) {
    throw new BadRequestException(`${label}: invalid path (${entryPath})`);
  }
  if (/^[A-Za-z]:/.test(norm) || norm.startsWith('/')) {
    throw new BadRequestException(
      `${label}: absolute path not allowed (${entryPath})`,
    );
  }
  const segments = norm.split('/');
  if (segments.some((s) => s === '..' || s === '.')) {
    throw new BadRequestException(
      `${label}: path traversal not allowed (${entryPath})`,
    );
  }
  if (segments.some((s) => s === '')) {
    throw new BadRequestException(`${label}: invalid path (${entryPath})`);
  }
  return norm;
}

/** The last path segment — what a dropped file is matched by. */
export function basenameOf(path: string): string {
  const slash = path.lastIndexOf('/');
  return slash < 0 ? path : path.slice(slash + 1);
}
