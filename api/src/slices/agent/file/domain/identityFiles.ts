import { normaliseWorkspacePath } from './secretStorePaths';

/**
 * The files a person may edit on an agent they manage from the user console
 * (RANCH-71): its character, what it knows about them, and its routine. Not
 * MEMORY.md (the agent's own), not agent.config.json, skills or anything the
 * runtime keeps; those stay an operator's, through the files of the admin
 * console. A template resync leaves these three alone once the agent has
 * them (`AGENT_OWNED_ROOT_FILES`), so an edit survives a restart.
 */
export const IDENTITY_FILES = ['SOUL.md', 'USER.md', 'HEARTBEAT.md'] as const;
export type IdentityFileName = (typeof IDENTITY_FILES)[number];

export function isIdentityFile(name: string): name is IdentityFileName {
  return (IDENTITY_FILES as readonly string[]).includes(name);
}

/**
 * Text for an agent's administrators sits between `<!-- admin-only -->` and
 * `<!-- /admin-only -->`; the runtime takes it out of what a turn of anybody
 * else reads (its `stripAdminBlocks`, CLEAN-232). The same pattern here, so a
 * person editing the file sees what the agent shows them and no more.
 */
const ADMIN_BLOCK_RE =
  /<!--\s*admin-only\s*-->[\s\S]*?<!--\s*\/admin-only\s*-->/g;
// One way to read the spaces, so a long run of them is scanned once.
const ADMIN_MARKER_RE = /<!--\s*(?:\/\s*)?admin-only\s*-->/i;

/**
 * Whether administrators' blocks mean anything in the file at `path`: the
 * runtime takes them out of the markdown it builds a turn from (SOUL.md,
 * AGENTS.md, USER.md, MEMORY.md, HEARTBEAT.md, a skill), so the file tools
 * keep them in any markdown file (RANCH-136).
 */
export function mayHoldAdminBlocks(path: string): boolean {
  return normaliseWorkspacePath(path).endsWith('.md');
}

/** Whether `text` opens or closes an administrators' block of its own. */
export function hasAdminMarker(text: string): boolean {
  return ADMIN_MARKER_RE.test(text);
}

/** The file as the person may see it: without its administrators' blocks. */
export function personView(stored: string): string {
  return stored
    .replace(/\r\n/g, '\n')
    .replace(ADMIN_BLOCK_RE, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** The administrators' blocks of a stored file, in their order. */
export function adminBlocksOf(stored: string): string[] {
  return stored.replace(/\r\n/g, '\n').match(ADMIN_BLOCK_RE) ?? [];
}

/**
 * The file to store after the person's edit: the administrators' blocks kept
 * as they were, first, then the person's text. Null when the edit carries
 * an admin-only marker of its own: it would hide text from the person or
 * open a block the next one closes, so it is refused, not cleaned.
 */
export function withPersonEdit(stored: string, edited: string): string | null {
  if (ADMIN_MARKER_RE.test(edited)) return null;
  const body = edited.replace(/\r\n/g, '\n').trim();
  const parts = [...adminBlocksOf(stored), body].filter((p) => p !== '');
  return parts.length ? `${parts.join('\n\n')}\n` : '';
}
