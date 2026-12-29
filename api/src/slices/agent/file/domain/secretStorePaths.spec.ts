import {
  SECRET_STORE_PATHS,
  isSecretStorePath,
  mayHoldSecretStore,
  normaliseWorkspacePath,
} from './secretStorePaths';
import {
  ACCESS_STORE_PATH,
  RUNTIME_OWNED_PREFIXES,
  isAccessStorePath,
  isTranscriptPath,
  mayHoldAccessStore,
  mayHoldTranscripts,
} from './importPath';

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

/**
 * RANCH-79: the transcript folders are matched the way the secret stores
 * are, from the one list an import already skips them by.
 */
describe('isTranscriptPath', () => {
  it.each([
    'sessions',
    'sessions/',
    'sessions/chat-1.jsonl',
    'data/sessions',
    'data/sessions/2026/chat-1.jsonl',
    './Data//Sessions\\chat-1.jsonl',
    'data%2Fsessions%2Fchat-1.jsonl',
  ])('«%s» is a transcript, or the folder of them', (path) => {
    expect(isTranscriptPath(path)).toBe(true);
  });

  it.each([
    '',
    'SOUL.md',
    'data',
    'data/notes.md',
    'sessions.md',
    'data/sessions-archive/x.jsonl',
    'skills/sessions/SKILL.md',
  ])('«%s» is not', (path) => {
    expect(isTranscriptPath(path)).toBe(false);
  });

  it('is built from the prefixes an import skips', () => {
    for (const prefix of RUNTIME_OWNED_PREFIXES) {
      expect(isTranscriptPath(prefix)).toBe(true);
      expect(isTranscriptPath(`${prefix}x.jsonl`)).toBe(true);
    }
  });
});

describe('mayHoldTranscripts', () => {
  it.each(['', '/', 'data', 'Data/', 'sessions', 'data/sessions/2026'])(
    'a folder operation on «%s» could reach a transcript',
    (path) => {
      expect(mayHoldTranscripts(path)).toBe(true);
    },
  );

  it.each(['skills', 'data/notes', 'memory', 'dat'])(
    'one on «%s» could not',
    (path) => {
      expect(mayHoldTranscripts(path)).toBe(false);
    },
  );
});

/**
 * RANCH-126: the agent's store of who is let in is one file, matched the
 * way the secret stores are.
 */
describe('isAccessStorePath', () => {
  it.each([
    'data/access.json',
    './Data//Access.JSON',
    'data\\access.json',
    'data%2Faccess.json',
    'data/access.json/',
  ])('«%s» is the store of who is let in', (path) => {
    expect(isAccessStorePath(path)).toBe(true);
  });

  it.each([
    '',
    'data',
    'access.json',
    'data/access.json.bak',
    'data/access.jsonl',
    'data/access',
    'data/access.json/x',
    'workspace/data/access.json',
    'data/sessions/access.json',
  ])('«%s» is not', (path) => {
    expect(isAccessStorePath(path)).toBe(false);
  });

  it('is the path the runtime keeps it at', () => {
    expect(ACCESS_STORE_PATH).toBe('data/access.json');
  });
});

describe('mayHoldAccessStore', () => {
  it.each(['', '/', 'data', 'Data/', 'data/access.json'])(
    'a folder operation on «%s» could reach the store',
    (path) => {
      expect(mayHoldAccessStore(path)).toBe(true);
    },
  );

  it.each(['skills', 'data/sessions', 'data/notes', 'dat', 'data/access'])(
    'one on «%s» could not',
    (path) => {
      expect(mayHoldAccessStore(path)).toBe(false);
    },
  );
});
