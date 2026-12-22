/**
 * Which files of an agent's workspace are its own, and which a restart
 * brings from its template. One place: the storage gateway copies by these
 * rules (`resyncFromTemplate`, `syncSkills`), and the answer to "what is
 * this agent built from" reads them (RANCH-79).
 */

/**
 * Prefixes the runtime writes to at run time (state that must survive
 * restarts). `resyncFromTemplate` refuses to overwrite anything under these:
 * only template-owned files (skills, instructions) are pushed on a restart.
 */
export const AGENT_OWNED_PREFIXES = [
  'data/',
  'memory/',
  'sessions/',
  'workspace/',
];

/**
 * Root-level identity files operators customize per agent (CLEAN-56: a
 * template resync on restart used to clobber an edited SOUL.md, the exact
 * "save + restart and my edit is gone" report). The template only PROVIDES
 * these to agents that don't have them yet; once present, the agent copy is
 * authoritative. Other root files (e.g. agent.config.json) keep template-wins
 * semantics so template updates still propagate on restart.
 */
export const AGENT_OWNED_ROOT_FILES: ReadonlySet<string> = new Set([
  'SOUL.md',
  'USER.md',
  'HEARTBEAT.md',
  'MEMORY.md',
]);

/**
 * Sentinel file written into every template-managed skill dir. `syncSkills`
 * wipes only dirs carrying it: a skill the agent wrote itself, or one
 * uploaded by hand, never gets one and survives restarts.
 */
export const MANAGED_SKILL_MARKER = '.ranch-managed';

const SKILLS_PREFIX = 'skills/';

export interface IWorkspaceEntry {
  path: string;
  size: number;
  etag: string;
}

export interface IWorkspaceOwnership {
  /**
   * Files a restart keeps as they are, and which the agent reads as
   * instructions or material: its identity files, the skills that are not
   * its template's, and anything else its template does not bring.
   */
  kept: IWorkspaceEntry[];
  /** What the runtime writes while it works, counted by folder. */
  state: { folder: string; files: number }[];
  /** The files those counts are of. */
  stateFiles: IWorkspaceEntry[];
}

/**
 * Sorts a workspace listing into what the agent keeps over its template and
 * what the runtime writes while it works. A copy of a template file and a
 * template-managed skill are in neither: a restart writes them again, so
 * they are described by the template, not by the workspace.
 *
 * `templatePaths` are the template's files, by the path a restart copies
 * them to.
 */
export function workspaceOwnership(
  entries: readonly IWorkspaceEntry[],
  templatePaths: ReadonlySet<string>,
): IWorkspaceOwnership {
  const managedSkills = new Set<string>();
  for (const { path } of entries) {
    if (!path.startsWith(SKILLS_PREFIX)) continue;
    const [dir, file] = path.slice(SKILLS_PREFIX.length).split('/');
    if (file === MANAGED_SKILL_MARKER) managedSkills.add(dir);
  }

  const kept: IWorkspaceEntry[] = [];
  const state = new Map<string, number>();
  const stateFiles: IWorkspaceEntry[] = [];
  for (const entry of entries) {
    const { path } = entry;
    // Left by an old template layout: a restart removes them.
    if (path.startsWith('.agent/')) continue;
    const owned = AGENT_OWNED_PREFIXES.find((prefix) =>
      path.startsWith(prefix),
    );
    if (owned) {
      const folder = owned.slice(0, -1);
      state.set(folder, (state.get(folder) ?? 0) + 1);
      stateFiles.push(entry);
      continue;
    }
    if (path.startsWith(SKILLS_PREFIX)) {
      const dir = path.slice(SKILLS_PREFIX.length).split('/')[0];
      if (!managedSkills.has(dir)) kept.push(entry);
      continue;
    }
    if (AGENT_OWNED_ROOT_FILES.has(path) || !templatePaths.has(path)) {
      kept.push(entry);
    }
  }
  return {
    kept: kept.sort((a, b) => a.path.localeCompare(b.path)),
    state: [...state.entries()]
      .map(([folder, files]) => ({ folder, files }))
      .sort((a, b) => a.folder.localeCompare(b.folder)),
    stateFiles: stateFiles.sort((a, b) => a.path.localeCompare(b.path)),
  };
}
