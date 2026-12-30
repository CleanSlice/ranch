/**
 * Every stored secret is in one table (RANCH-79, K3). This spec reads the
 * `.prisma` files of every slice and fails where a column could hold one
 * and nobody decided what it is:
 *
 *  1. A column whose name looks like a credential is filed: sealed (it is in
 *     `SECRET_COLUMNS`), deliberately not sealed with the reason
 *     (`STORED_NOT_SEALED`), a one-way hash, or not a secret with the
 *     reason. A new column fails until it is filed.
 *  2. Everything the table names exists in the schema as a text column, and
 *     so does every hash column it names.
 *  3. A share link's token is filed as deliberately not sealed.
 *  4. No filing is left behind by a column that is gone.
 */
import { readFileSync, readdirSync } from 'fs';
import { join, relative, sep } from 'path';
import {
  SECRET_COLUMNS,
  STORED_NOT_SEALED,
  secretColumnName,
} from './secretColumns';

const SLICES = join(__dirname, '..', '..', '..');

function prismaFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return prismaFiles(path);
    return entry.name.endsWith('.prisma') ? [path] : [];
  });
}

interface IColumn {
  model: string;
  column: string;
  type: string;
  file: string;
}

const SCALARS = new Set([
  'String',
  'Int',
  'BigInt',
  'Float',
  'Decimal',
  'Boolean',
  'DateTime',
  'Json',
  'Bytes',
]);

/** Every scalar column of every model, read from the slice files. */
function columns(): IColumn[] {
  const found: IColumn[] = [];
  for (const path of prismaFiles(SLICES)) {
    const file = relative(SLICES, path).split(sep).join('/');
    let model: string | null = null;
    for (const raw of readFileSync(path, 'utf8').split(/\r?\n/)) {
      const line = raw.replace(/\/\/.*$/, '').trim();
      const opened = /^model\s+(\w+)\s*\{/.exec(line);
      if (opened) {
        model = opened[1];
        continue;
      }
      if (line === '}') {
        model = null;
        continue;
      }
      if (!model || !line || line.startsWith('@@')) continue;
      const field = /^(\w+)\s+(\w+)(\[\]|\?)?/.exec(line);
      if (!field || !SCALARS.has(field[2])) continue;
      found.push({
        model,
        column: field[1],
        type: `${field[2]}${field[3] ?? ''}`,
        file,
      });
    }
  }
  return found;
}

/** A column name that looks like a credential. */
const SECRET_SHAPED =
  /(key|token|secret|password|passphrase|auth_?value|webhook|credential|verifier|cookie|hash|signing|bearer|private)/i;

/** The two columns that hold a setting's value, whatever the setting is. */
const SETTING_VALUES = new Set(['Setting.value', 'AssistantSettingPin.value']);

const ONE_WAY = 'a one-way hash of the secret, which is not stored';
const AN_ID = 'the id of a row, not a credential';
const A_COUNT = 'a count of language-model tokens, not a token';
const A_NAME = 'a name the installation gave a thing, shown in the consoles';

/**
 * Columns that look like a credential and are not one, each with why.
 * `Model.column`.
 */
const NOT_A_SECRET: Record<string, string> = {
  'ApiKey.keyHash': ONE_WAY,
  // A person's client key (RANCH-121): SHA-256 of 32 random bytes, looked
  // up by, never read back.
  'McpConnection.keyHash': ONE_WAY,
  'Session.secretHash': ONE_WAY,
  'ShareVisitor.proofHash': ONE_WAY,
  'User.password':
    'a password hash (argon2id, or bcrypt until the next sign-in): one-way, see docs/operations/password-storage.md',
  'AgentPeer.tokenHash':
    'SHA-256 of the pair credential, for the lookup the sealed token cannot serve',
  'Agent.llmCredentialId': AN_ID,
  'Template.llmCredentialId': AN_ID,
  'Usage.llmCredentialId': AN_ID,
  'AgentEvent.apiKeyId': AN_ID,
  'Agent.peersServedHash':
    'a checksum of the peer list an agent was last handed, to tell when it changed',
  'AgentEvent.dedupeKey': 'what makes two reports of one event the same event',
  'AgentIncident.openKey':
    'what makes an incident the one open incident of its kind',
  'FileChangeProposal.contentKey':
    'where the proposed content lies in storage, not what opens it',
  'BrowserSession.accountKey': A_NAME,
  'BrowserSession.profileKey':
    'the name of the session’s profile folder in the pool, not what opens it',
  'IntegrationAccount.accountKey': A_NAME,
  'ChatSession.sessionKey': 'the name of a conversation: channel and visitor',
  'ChatMessageSource.sessionKey':
    'the name of a conversation: channel and visitor',
  'ChatTopic.key': 'the stable name of a topic',
  'StatFigure.key': 'the name of a figure in the statistics registry',
  'SealedState.keyVersion': 'the version number of the key, not the key',
  'SealedState.keyCheck':
    'a constant sealed with the key: opening it proves the key and tells nothing',
  'PaddockEvaluation.reportS3Key': 'where a report lies in storage',
  'Skill.tokenEstimate': A_COUNT,
  'Usage.inputTokens': A_COUNT,
  'Usage.outputTokens': A_COUNT,
};

describe('stored secrets census', () => {
  const all = columns();
  const byName = new Map(all.map((c) => [`${c.model}.${c.column}`, c]));
  const sealed = new Set(SECRET_COLUMNS.map(secretColumnName));
  const notSealed = new Map(STORED_NOT_SEALED.map((c) => [c.column, c.why]));

  it('reads the schema: the slices declare models, and the known ones are there', () => {
    expect(all.length).toBeGreaterThan(200);
    expect(byName.has('LlmCredential.apiKey')).toBe(true);
    expect(byName.has('Setting.value')).toBe(true);
  });

  it('files every column whose name looks like a credential', () => {
    const unfiled = all
      .filter(
        (c) =>
          SECRET_SHAPED.test(c.column) ||
          SETTING_VALUES.has(`${c.model}.${c.column}`),
      )
      .map((c) => `${c.model}.${c.column}`)
      .filter(
        (name) =>
          !sealed.has(name) && !notSealed.has(name) && !(name in NOT_A_SECRET),
      );
    // A column named here is new or was never decided. If it holds a
    // secret the API must read back, add it to SECRET_COLUMNS
    // (secretColumns.ts); if it is one on purpose left readable, to
    // STORED_NOT_SEALED with the reason; otherwise to NOT_A_SECRET above.
    expect(unfiled).toEqual([]);
  });

  it('files nothing twice', () => {
    for (const name of sealed) {
      expect(notSealed.has(name)).toBe(false);
      expect(name in NOT_A_SECRET).toBe(false);
    }
    for (const name of notSealed.keys()) {
      expect(name in NOT_A_SECRET).toBe(false);
    }
    expect(sealed.size).toBe(SECRET_COLUMNS.length);
  });

  it('seals only text columns that exist, and every hash column exists', () => {
    for (const entry of SECRET_COLUMNS) {
      const column = byName.get(secretColumnName(entry));
      expect({ name: secretColumnName(entry), type: column?.type }).toEqual({
        name: secretColumnName(entry),
        type: expect.stringMatching(/^String\??$/),
      });
      expect(entry.kind.trim()).not.toBe('');
      if (entry.hashColumn) {
        const hash = byName.get(`${entry.model}.${entry.hashColumn}`);
        expect({ hash: entry.hashColumn, type: hash?.type }).toEqual({
          hash: entry.hashColumn,
          type: 'String?',
        });
      }
    }
  });

  it('holds the stored secrets the audit named', () => {
    for (const name of [
      'LlmCredential.apiKey',
      'McpServer.authValue',
      'McpOauthState.codeVerifier',
      'Setting.value',
      'AssistantSettingPin.value',
      'AgentPeer.token',
      'AgentPeer.outboundToken',
      'AgentEventDestination.webhookUrl',
      'AgentEventDestination.botToken',
    ]) {
      expect(sealed.has(name)).toBe(true);
    }
  });

  it("files a share link's token as deliberately not sealed, with the reason", () => {
    expect(sealed.has('AgentShareLink.token')).toBe(false);
    expect(notSealed.get('AgentShareLink.token')).toMatch(/shown|show/);
  });

  it('gives a reason for everything left readable', () => {
    for (const [name, why] of notSealed) {
      expect(byName.has(name)).toBe(true);
      expect(why.trim().length).toBeGreaterThan(20);
    }
  });

  it('keeps no filing for a column that is gone', () => {
    const gone = [...Object.keys(NOT_A_SECRET), ...notSealed.keys()].filter(
      (name) => !byName.has(name),
    );
    expect(gone).toEqual([]);
  });
});
