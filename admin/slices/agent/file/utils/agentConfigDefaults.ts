/**
 * What each key of agent.config.json is and what the runtime uses when the
 * key is absent (RANCH-52). The editor shows it at the end of the key's line,
 * `// default 16384 · longest reply`, and marks a value that differs from it.
 *
 * The file itself stays plain JSON: the runtime reads it with `JSON.parse`
 * and, when that fails, logs an error and runs the agent on its defaults —
 * a comment typed into the file would silently reset the whole config.
 *
 * The defaults are the runtime's `AGENT_CONFIG_DEFAULTS`
 * (src/slices/runtime/init/domain/init.types.ts in CleanSlice/runtime) and
 * the memory and instinct defaults it spreads in, as of RUNTIME_DEFAULTS_AT.
 * When the runtime changes one, change it here in the same release.
 *
 * No Vue / Monaco imports: this file runs under `bun test`.
 */

/** The runtime commit these defaults were read from. */
export const RUNTIME_DEFAULTS_AT = 'runtime 82527f0 (2026-12-02)';

export interface IConfigKey {
  /** The runtime's value when the key is absent; undefined when it has none. */
  default?: unknown;
  /** A few words: what the key decides. */
  note: string;
  /** An object whose own keys are free (tool names, server entries): not checked. */
  freeKeys?: boolean;
}

/** Every key the runtime reads, by dotted path. Objects are listed too. */
export const AGENT_CONFIG_KEYS: Readonly<Record<string, IConfigKey>> = {
  maxIterations: { default: 25, note: 'tool rounds in one turn before it stops' },
  taskLabelLength: { default: 60, note: 'characters of a task label' },
  maxTokens: { default: 16384, note: 'longest reply, in tokens' },
  accessStrategy: {
    default: 'approval',
    note: 'who may chat over messengers: open, public, allowlist, code, approval',
  },
  allowlist: { default: [], note: 'Telegram ids let in by the allowlist strategy' },
  accessCode: { default: '', note: 'the code the code strategy asks for' },

  heartbeat: { note: 'scheduled checks from HEARTBEAT.md' },
  'heartbeat.intervalMin': { default: 30, note: 'minutes between checks' },

  session: { note: 'how a conversation is kept and summarised' },
  'session.compactionThreshold': { default: 60, note: 'events before the history is summarised' },
  'session.compactionBytesThreshold': { default: 200000, note: 'bytes before the history is summarised' },
  'session.recentKeep': { default: 20, note: 'latest events kept word for word after a summary' },
  'session.contextBudgetChars': { default: 400000, note: 'most history characters sent to the model' },
  'session.idleCompactMin': { default: 30, note: 'idle minutes before a long session is summarised; 0 off' },
  'session.hardLimitPct': { default: 90, note: '% of the budget at which a running task is summarised' },

  memory: { note: 'memory files, review and learned behaviours' },
  'memory.limits': { note: 'characters of each file kept in the prompt' },
  'memory.limits.soul': { default: 12000, note: 'SOUL.md' },
  'memory.limits.user': { default: 1375, note: 'USER.md' },
  'memory.limits.memory': { default: 2200, note: 'MEMORY.md' },
  'memory.limits.heartbeat': { default: 1000, note: 'HEARTBEAT.md' },
  'memory.limits.daily': { default: 4000, note: 'one day of daily notes' },
  'memory.review': { note: 'background review that files facts into MEMORY.md' },
  'memory.review.enabled': { default: true, note: 'review on or off' },
  'memory.review.everyTurns': { default: 10, note: 'turns between reviews' },
  'memory.instincts': { note: 'behaviours learned from corrections' },
  'memory.instincts.enabled': { default: true, note: 'learning on or off' },
  'memory.instincts.bands': { note: 'confidence thresholds' },
  'memory.instincts.bands.suggested': { default: 0.3, note: 'shown as a suggestion from' },
  'memory.instincts.bands.apply': { default: 0.5, note: 'applied from' },
  'memory.instincts.bands.core': { default: 0.8, note: 'treated as a rule from' },
  'memory.instincts.start': { note: 'starting confidence by source' },
  'memory.instincts.start.correction': { default: 0.6, note: 'a correction' },
  'memory.instincts.start.errorResolution': { default: 0.5, note: 'a fixed error' },
  'memory.instincts.start.repetition': { default: 0.5, note: 'a repeated request' },
  'memory.instincts.start.explicitRule': { default: 0.9, note: 'a rule said outright' },
  'memory.instincts.reinforce': { default: 0.05, note: 'confidence added when confirmed' },
  'memory.instincts.correct': { default: 0.2, note: 'confidence taken when contradicted' },
  'memory.instincts.decay': { default: 0.05, note: 'confidence lost per decay period' },
  'memory.instincts.decayDays': { default: 14, note: 'days in a decay period' },
  'memory.instincts.maxInjected': { default: 8, note: 'learned behaviours in one prompt' },
  'memory.dailyNotes': {
    default: true,
    note: 'daily notes go into every visitor’s prompt; off for a public agent',
  },
  'memory.ownerBlock': { default: true, note: 'Telegram "Bot Owner" block in MEMORY.md' },

  contextBudget: { note: 'characters of the always-on prompt, by section' },
  'contextBudget.total': { default: 48000, note: 'whole prompt' },
  'contextBudget.sections': { note: 'per section' },
  'contextBudget.sections.soul': { default: 12000, note: 'SOUL.md' },
  'contextBudget.sections.tooling': { default: 6000, note: 'tool descriptions' },
  'contextBudget.sections.skillsCatalog': { default: 3000, note: 'skill list' },
  'contextBudget.sections.memory': { default: 2200, note: 'MEMORY.md' },
  'contextBudget.sections.dailyNotes': { default: 8000, note: 'daily notes' },
  'contextBudget.sections.alwaysSkills': { default: 12000, note: 'skills always loaded' },
  'contextBudget.sections.instincts': { default: 2500, note: 'learned behaviours' },

  skills: { note: 'how skills reach a turn' },
  'skills.selection': { default: 'model', note: 'model: the agent loads a skill; keyword: word match' },
  'skills.retainTurns': { default: 3, note: 'turns a loaded skill stays after its last use' },
  'skills.exclude': { default: [], note: 'skills this agent never loads' },

  s3: { note: 'workspace backup to storage' },
  's3.syncIntervalSec': { default: 0, note: 'seconds between full backups; 0 off' },
  's3.watcherDebounceMs': { default: 30000, note: 'wait before a changed file is pushed, ms' },

  tools: { note: 'built-in tools' },
  'tools.spawnAgent': { note: 'sub-agents' },
  'tools.spawnAgent.timeoutMin': { default: 5, note: 'minutes a sub-agent may run' },
  'tools.spawnAgent.outputLimit': { default: 4000, note: 'characters of its answer kept' },
  'tools.browser': { note: 'browser tool' },
  'tools.browser.outputLimit': { default: 5000, note: 'characters of a page kept' },
  'tools.webFetch': { note: 'web_fetch tool' },
  'tools.webFetch.maxChars': { default: 8000, note: 'characters of a fetched page kept' },
  'tools.maxOutputChars': { default: 16000, note: 'characters of any tool result sent to the model' },
  'tools.enabled': { default: [], note: 'built-in tools kept; empty keeps every tool' },
  'tools.coreCatalogue': {
    default: ['exec', 'file', 'http', 'web_fetch', 'memory_search', 'secret_get', 'skill_load', 'tool_describe'],
    note: 'tools described in full in every prompt',
  },
  'tools.callsPerTurn': { default: {}, note: 'most calls of one tool per turn, by tool name', freeKeys: true },
  'tools.delegate': { note: 'delegate_task workers' },
  'tools.delegate.timeoutMs': { default: 300000, note: 'ms a worker may run' },
  'tools.delegate.maxParallel': { default: 5, note: 'workers at once' },
  'tools.delegate.summaryChars': { default: 4000, note: 'characters of a worker’s report' },
  'tools.delegate.allowWrite': { default: false, note: 'workers may change things' },

  message: { note: 'caps on a person’s message' },
  'message.maxChars': { default: 4000, note: 'characters of a message sent to the model' },
  'message.maxCharsWithAttachments': { default: 48000, note: 'with an attachment' },

  stopPhrases: {
    default: ['/stop', 'stop', 'abort', 'cancel', 'halt', 'enough', 'quit'],
    note: 'words that cancel running tasks',
  },
  managedFiles: { default: ['SOUL.md'], note: 'files reset from the template on every start' },
  syncSkills: { default: true, note: 'skills refreshed from the template on start' },
  mcps: { note: 'extra MCP servers for this agent', freeKeys: true },
};

/** One key of the file, where it is. Lines are 1-based. */
export interface IConfigEntry {
  path: string;
  /** The line of the key. */
  line: number;
  /** The line where its value ends. */
  endLine: number;
  value: unknown;
  kind: 'object' | 'array' | 'scalar';
}

class NotJson extends Error {}

/**
 * Every key of a JSON object document with its line, or null when the text is
 * not a JSON object. Keys inside arrays are not listed: no entry of
 * agent.config.json needs a note per array item.
 */
export function configEntries(text: string): IConfigEntry[] | null {
  let pos = 0;
  const entries: IConfigEntry[] = [];
  const lineStarts = [0];
  for (let i = 0; i < text.length; i += 1) {
    if (text.charCodeAt(i) === 10) lineStarts.push(i + 1);
  }
  const lineAt = (index: number): number => {
    let lo = 0;
    let hi = lineStarts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (lineStarts[mid]! <= index) lo = mid;
      else hi = mid - 1;
    }
    return lo + 1;
  };

  const fail = (): never => {
    throw new NotJson();
  };
  const space = () => {
    while (pos < text.length && /\s/.test(text[pos]!)) pos += 1;
  };
  const stringToken = (): string => {
    const start = pos;
    if (text[pos] !== '"') fail();
    pos += 1;
    while (pos < text.length && text[pos] !== '"') {
      if (text[pos] === '\\') pos += 1;
      pos += 1;
    }
    if (pos >= text.length) fail();
    pos += 1;
    return JSON.parse(text.slice(start, pos)) as string;
  };

  // The parsed value; the keys of an object are recorded under `prefix`
  // (null inside an array, where nothing is recorded).
  const value = (prefix: string | null): unknown => {
    space();
    const ch = text[pos];
    if (ch === '{') {
      pos += 1;
      const out: Record<string, unknown> = {};
      space();
      if (text[pos] === '}') {
        pos += 1;
        return out;
      }
      for (;;) {
        space();
        const keyAt = pos;
        const key = stringToken();
        space();
        if (text[pos] !== ':') fail();
        pos += 1;
        const path = prefix === null ? null : prefix ? `${prefix}.${key}` : key;
        const index = path === null ? -1 : entries.length;
        if (path !== null) {
          entries.push({ path, line: lineAt(keyAt), endLine: 0, value: undefined, kind: 'scalar' });
        }
        const v = value(path);
        out[key] = v;
        if (index >= 0) {
          const entry = entries[index]!;
          entry.value = v;
          entry.endLine = lineAt(pos - 1);
          entry.kind = Array.isArray(v)
            ? 'array'
            : v !== null && typeof v === 'object'
              ? 'object'
              : 'scalar';
        }
        space();
        if (text[pos] === ',') {
          pos += 1;
          continue;
        }
        if (text[pos] === '}') {
          pos += 1;
          return out;
        }
        fail();
      }
    }
    if (ch === '[') {
      pos += 1;
      const out: unknown[] = [];
      space();
      if (text[pos] === ']') {
        pos += 1;
        return out;
      }
      for (;;) {
        out.push(value(null));
        space();
        if (text[pos] === ',') {
          pos += 1;
          continue;
        }
        if (text[pos] === ']') {
          pos += 1;
          return out;
        }
        fail();
      }
    }
    if (ch === '"') return stringToken();
    const m = /^(?:-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?|true|false|null)/.exec(
      text.slice(pos, pos + 64),
    );
    if (!m) return fail();
    pos += m[0].length;
    return JSON.parse(m[0]);
  };

  try {
    space();
    if (text[pos] !== '{') return null;
    value('');
    space();
    return pos === text.length ? entries : null;
  } catch (e) {
    if (e instanceof NotJson || e instanceof SyntaxError) return null;
    throw e;
  }
}

function sameValue(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/** A default as it reads at the end of a line: short. */
function shown(value: unknown): string {
  if (Array.isArray(value)) {
    if (value.length === 0) return '[] (none)';
    const text = JSON.stringify(value);
    return text.length <= 32 ? text : `${value.length} entries`;
  }
  if (value !== null && typeof value === 'object') {
    return Object.keys(value).length === 0 ? '{} (none)' : 'an object';
  }
  return JSON.stringify(value);
}

export type ConfigHintKind = 'default' | 'changed' | 'note' | 'unknown';

export interface IConfigHint {
  /** The line the hint goes at the end of. */
  line: number;
  kind: ConfigHintKind;
  /** What is shown, without the leading `//`. */
  text: string;
  /** The longer form, for a hover. */
  detail: string;
}

/** Keys that hold a note for a person, not a setting: never flagged. */
const COMMENT_KEY = /^_comment/;

/**
 * The hint for each key of agent.config.json, or [] while the text is not
 * valid JSON (the editor's own JSON check says so then).
 */
export function configHints(text: string): IConfigHint[] {
  const entries = configEntries(text);
  if (!entries) return [];
  const freePrefixes = Object.entries(AGENT_CONFIG_KEYS)
    .filter(([, k]) => k.freeKeys)
    .map(([p]) => `${p}.`);
  const hints: IConfigHint[] = [];
  for (const entry of entries) {
    const last = entry.path.slice(entry.path.lastIndexOf('.') + 1);
    if (COMMENT_KEY.test(last)) continue;
    if (freePrefixes.some((prefix) => entry.path.startsWith(prefix))) continue;
    const key = AGENT_CONFIG_KEYS[entry.path];
    // An object's hint goes on its opening line; any other, where it ends.
    const line = entry.kind === 'object' ? entry.line : entry.endLine;
    if (!key) {
      hints.push({
        line,
        kind: 'unknown',
        text: 'not a runtime setting · ignored',
        detail: `\`${entry.path}\` is not a key the runtime reads (${RUNTIME_DEFAULTS_AT}), so it changes nothing. Check the spelling.`,
      });
      continue;
    }
    if (key.default === undefined) {
      hints.push({ line, kind: 'note', text: key.note, detail: `\`${entry.path}\`: ${key.note}.` });
      continue;
    }
    const changed = !sameValue(entry.value, key.default);
    hints.push({
      line,
      kind: changed ? 'changed' : 'default',
      text: `default ${shown(key.default)} · ${key.note}`,
      detail:
        `\`${entry.path}\`: ${key.note}. Runtime default: \`${JSON.stringify(key.default)}\`` +
        (changed
          ? ' — this file sets another value.'
          : ' — this file sets the same value.'),
    });
  }
  return hints;
}

/** Whether a workspace or template path is an agent.config.json. */
export function isAgentConfigPath(path: string): boolean {
  return path === 'agent.config.json' || path.endsWith('/agent.config.json');
}
