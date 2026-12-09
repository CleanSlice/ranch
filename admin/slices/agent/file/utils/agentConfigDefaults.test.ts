import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  AGENT_CONFIG_KEYS,
  configEntries,
  configHints,
  isAgentConfigPath,
  type IConfigEntry,
  type IConfigHint,
} from './agentConfigDefaults';

const FILE = `{
  "maxTokens": 1500,
  "maxIterations": 25,
  "_comment_access": "kept for people",
  "session": {
    "compactionThreshold": 20
  },
  "stopPhrases": [
    "stop"
  ],
  "tools": { "callsPerTurn": { "query_knowledge": 4 } },
  "maxTokenz": 10
}`;

const brief = (e: IConfigEntry | undefined) =>
  e ? { line: e.line, endLine: e.endLine, kind: e.kind, value: e.value } : null;

describe('configEntries', () => {
  test('finds every object key with the line of the key and of its value end', () => {
    const entries = configEntries(FILE) ?? [];
    const byPath = new Map(entries.map((e) => [e.path, e]));
    expect(brief(byPath.get('maxTokens'))).toEqual({ line: 2, endLine: 2, kind: 'scalar', value: 1500 });
    expect(brief(byPath.get('session'))).toEqual({
      line: 5,
      endLine: 7,
      kind: 'object',
      value: { compactionThreshold: 20 },
    });
    expect(byPath.get('session.compactionThreshold')?.line).toBe(6);
    expect(brief(byPath.get('stopPhrases'))).toEqual({ line: 8, endLine: 10, kind: 'array', value: ['stop'] });
    expect(byPath.get('tools.callsPerTurn.query_knowledge')?.value).toBe(4);
  });

  test('is null for text that is not a JSON object', () => {
    expect(configEntries('{ "a": 1, }')).toBe(null);
    expect(configEntries('{ "a": 1 // comment\n}')).toBe(null);
    expect(configEntries('[1, 2]')).toBe(null);
    expect(configEntries('{ "a": 1 } x')).toBe(null);
  });

  test('reads escaped quotes in strings', () => {
    const entries = configEntries('{ "a": "say \\"hi\\"", "b": 2 }') ?? [];
    expect(entries.map((e) => e.path)).toEqual(['a', 'b']);
    expect(entries[0]?.value).toBe('say "hi"');
  });
});

describe('configHints', () => {
  const hints = configHints(FILE);
  const at = (line: number): Array<Pick<IConfigHint, 'kind' | 'text'>> =>
    hints.filter((h) => h.line === line).map((h) => ({ kind: h.kind, text: h.text }));

  test('a changed value says the default and is marked changed', () => {
    expect(at(2)).toEqual([{ kind: 'changed', text: 'default 16384 · longest reply, in tokens' }]);
  });

  test('a value equal to the default is marked so', () => {
    expect(at(3)[0]?.kind).toBe('default');
  });

  test('an object key carries its note on its opening line', () => {
    expect(at(5)[0]?.kind).toBe('note');
  });

  test('an array hint goes where the array ends', () => {
    expect(at(10)[0]?.kind).toBe('changed');
  });

  test('comments for people and free-keyed objects are left alone', () => {
    expect(at(4)).toEqual([]);
    expect(hints.some((h) => h.detail.includes('query_knowledge'))).toBe(false);
  });

  test('a key the runtime does not read is called out', () => {
    expect(at(12)[0]?.kind).toBe('unknown');
  });

  test('nothing while the JSON is broken', () => {
    expect(configHints('{ "maxTokens": 1500, ')).toEqual([]);
  });
});

describe('the Rancher template', () => {
  test('every key it sets is one the runtime reads', () => {
    const path = fileURLToPath(new URL('../../../../../rancher/.agent/agent.config.json', import.meta.url));
    const unknown = configHints(readFileSync(path, 'utf8')).filter((h) => h.kind === 'unknown');
    expect(unknown).toEqual([]);
  });
});

describe('the catalogue', () => {
  test('every dotted key has its parent listed', () => {
    for (const path of Object.keys(AGENT_CONFIG_KEYS)) {
      const dot = path.lastIndexOf('.');
      if (dot > 0) expect(AGENT_CONFIG_KEYS[path.slice(0, dot)] !== undefined).toBe(true);
    }
  });

  test('isAgentConfigPath', () => {
    expect(isAgentConfigPath('agent.config.json')).toBe(true);
    expect(isAgentConfigPath('.agent/agent.config.json')).toBe(true);
    expect(isAgentConfigPath('data/agent.config.json.bak')).toBe(false);
  });
});
