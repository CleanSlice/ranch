import {
  SECRET_STORE_PATHS,
  isSecretStorePath,
  mayHoldSecretStore,
  normaliseWorkspacePath,
} from './secretStorePaths';

/**
 * RANCH-8, audit §2 (FR-010, FR-012). The secret stores of a workspace are
 * matched however a path is spelled: a rule that `data/secrets/x.json`
 * passes and `./data//Secrets/x.json` does not is no rule.
 */
describe('isSecretStorePath', () => {
  it.each([
    'data/secrets/agent.json',
    'data/secrets/user-1.json',
    'data/channels/telegram.json',
    'data/channels/status.json',
    'data/channels.json',
    'browser-state/admin/default.json',
    'browser-state/admin-default.json',
    // The folders themselves.
    'data/secrets',
    'data/secrets/',
    'data/channels',
    'browser-state',
    // Other spellings of the same keys.
    './data/secrets/agent.json',
    'data//secrets/agent.json',
    'data\\secrets\\agent.json',
    'Data/Secrets/Agent.json',
    'DATA/CHANNELS.JSON',
    'data%2Fsecrets%2Fagent.json',
    'data%5Csecrets%5Cagent.json',
    'data/./secrets/agent.json',
    'browser-state/',
    '/data/secrets/agent.json',
  ])('%p is a secret store', (path) => {
    expect(isSecretStorePath(path)).toBe(true);
  });

  it.each([
    'notes.md',
    'agent.config.json',
    'data/usage.json',
    'data/sessions/bridle:admin.jsonl',
    'data/secrets.md',
    'data/secretsx/a.json',
    'data/channels.json.bak',
    'data/channelsx/a.json',
    'browser-statement.md',
    'memory/data/secrets/notes.md',
    'skills/browser-state/SKILL.md',
    '',
  ])('%p is not', (path) => {
    expect(isSecretStorePath(path)).toBe(false);
  });
});

describe('mayHoldSecretStore: a folder operation that could reach one', () => {
  it.each([
    '',
    '.',
    'data',
    'data/',
    'DATA',
    'data/secrets',
    'browser-state',
    'data/channels/x',
  ])('%p', (path) => {
    expect(mayHoldSecretStore(path)).toBe(true);
  });

  it.each(['skills', 'memory', 'data/sessions', 'workspace/data'])(
    'not %p',
    (path) => {
      expect(mayHoldSecretStore(path)).toBe(false);
    },
  );
});

describe('normaliseWorkspacePath', () => {
  it('decodes once, reads a backslash as /, drops empty and . segments and the trailing /, lower-cases', () => {
    expect(normaliseWorkspacePath('./Data//Secrets\\x.json/')).toBe(
      'data/secrets/x.json',
    );
    expect(normaliseWorkspacePath('data%2Fsecrets')).toBe('data/secrets');
    // Once: a doubly encoded separator stays a character.
    expect(normaliseWorkspacePath('data%252Fsecrets')).toBe('data%2fsecrets');
    expect(normaliseWorkspacePath('100%')).toBe('100%');
  });

  it('keeps `..` for the gateway to refuse', () => {
    expect(normaliseWorkspacePath('a/../data/secrets')).toBe(
      'a/../data/secrets',
    );
  });

  it('the four stores, as data-model.md lists them', () => {
    expect([...SECRET_STORE_PATHS]).toEqual([
      'data/secrets/',
      'data/channels/',
      'data/channels.json',
      'browser-state/',
    ]);
  });
});
