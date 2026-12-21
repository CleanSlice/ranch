import { createHash, randomBytes } from 'crypto';
import {
  SECRET_COLUMNS,
  secretBinding,
} from '../prisma/secretColumns/secretColumns';
import { isSealed, open, seal } from '../prisma/secretColumns/secretEnvelope';
import {
  PRINTED_SECRETS_KEYS,
  SecretsKeyRefusal,
} from '../prisma/secretColumns/secretsKey';
import {
  SealedStateRefusal,
  SealedStateService,
  type ISealedMarker,
  type ISealedStore,
} from './sealedState.service';
import { START_REPORT_KINDS } from './startReport.service';

/**
 * The start rules of the sealed state, row by row
 * (specs/050, contracts/start-rules.md):
 *
 * | RANCH_SECRETS_KEY          | database      | from source      | released         |
 * |----------------------------|---------------|------------------|------------------|
 * | absent                     | never sealed  | starts, reports  | starts, reports  |
 * | present                    | never sealed  | seals, starts    | seals, starts    |
 * | absent or wrong            | sealed        | refuses          | refuses          |
 * | printed in the repository  | any           | starts, warns    | refuses          |
 *
 * The database here is a few arrays in memory behind the interface the
 * pass writes through. The same pass on a real database, through the real
 * client, is in the README of prisma/secretColumns.
 */
type Row = Record<string, unknown>;

const RELEASED = { RANCH_VERSION: '0.3.184' };
const SOURCE = {};
const sha = (value: string) => createHash('sha256').update(value).digest('hex');
const newKeyText = () => randomBytes(32).toString('base64');
const keyOf = (text: string) => ({
  version: 1,
  bytes: Buffer.from(text, 'base64'),
});

/** Which columns identify a row of each model in the fake. */
const KEYS: Record<string, string[]> = {
  LlmCredential: ['id'],
  McpServer: ['id'],
  McpOauthState: ['state'],
  Setting: ['id'],
  AssistantSettingPin: ['group', 'name'],
  AgentPeer: ['id'],
  AgentEventDestination: ['id'],
};

/** An installation with one stored secret of every kind, none sealed. */
function plainTables(): Record<string, Row[]> {
  return {
    LlmCredential: [
      { id: 'c1', apiKey: 'sk-made-up-one' },
      { id: 'c2', apiKey: 'sk-made-up-two' },
    ],
    McpServer: [
      { id: 'm1', authValue: '{"X-Foo":"made-up"}' },
      { id: 'm2', authValue: null },
    ],
    McpOauthState: [
      { state: 'state-made-up', codeVerifier: 'verifier-made-up' },
    ],
    Setting: [
      {
        id: 's1',
        group: 'integrations',
        name: 'github_pat',
        value: 'ghp_made_up',
      },
      { id: 's2', group: 'general', name: 'welcome_text', value: 'Hello' },
      { id: 's3', group: 'general', name: 'empty', value: '' },
    ],
    AssistantSettingPin: [
      {
        group: 'integrations',
        name: 'github_pat',
        value: 'ghp_approved_made_up',
      },
    ],
    AgentPeer: [
      {
        id: 'p1',
        token: 'ap_made_up_one',
        tokenHash: null,
        outboundToken: null,
      },
      { id: 'p2', token: null, tokenHash: null, outboundToken: 'out-made-up' },
    ],
    AgentEventDestination: [
      { id: 'slack', webhookUrl: null, botToken: 'xoxb-made-up' },
    ],
  };
}

class FakeStore implements ISealedStore {
  marker: ISealedMarker | null = null;
  /** Every write, in order: `Model` or `marker`. */
  writes: string[] = [];
  /** Throws on the write with this number (1 is the first), once. */
  failOnWrite: number | null = null;
  reads = 0;

  constructor(public tables: Record<string, Row[]> = plainTables()) {}

  // eslint-disable-next-line @typescript-eslint/require-await
  async rows(model: string, columns: readonly string[]) {
    this.reads += 1;
    return (this.tables[model] ?? []).map((row) => ({
      key: Object.fromEntries(KEYS[model].map((k) => [k, row[k]])),
      values: Object.fromEntries(columns.map((c) => [c, row[c]])),
    }));
  }

  // eslint-disable-next-line @typescript-eslint/require-await
  async write(model: string, key: Row, unchanged: Row, data: Row) {
    this.interruptIfAsked();
    const row = (this.tables[model] ?? []).find((r) =>
      Object.entries({ ...key, ...unchanged }).every(([k, v]) => r[k] === v),
    );
    if (!row) return false;
    Object.assign(row, data);
    this.writes.push(model);
    return true;
  }

  // eslint-disable-next-line @typescript-eslint/require-await
  async readMarker() {
    return this.marker;
  }

  // eslint-disable-next-line @typescript-eslint/require-await
  async writeMarker(marker: ISealedMarker) {
    this.interruptIfAsked();
    this.marker = marker;
    this.writes.push('marker');
  }

  // eslint-disable-next-line @typescript-eslint/require-await
  async clearMarker() {
    if (this.marker) this.writes.push('marker cleared');
    this.marker = null;
  }

  /** The record of a pass under way. */
  pass: ISealedMarker | null = null;

  // eslint-disable-next-line @typescript-eslint/require-await
  async readPass() {
    return this.pass;
  }

  // eslint-disable-next-line @typescript-eslint/require-await
  async writePass(pass: ISealedMarker) {
    this.interruptIfAsked();
    this.pass = pass;
    this.writes.push('pass');
  }

  // eslint-disable-next-line @typescript-eslint/require-await
  async clearPass() {
    if (this.pass) this.writes.push('pass cleared');
    this.pass = null;
  }

  private interruptIfAsked() {
    if (this.failOnWrite === null) return;
    this.failOnWrite -= 1;
    if (this.failOnWrite === 0) {
      this.failOnWrite = null;
      throw new Error('connection lost (made up)');
    }
  }

  snapshot(): string {
    return JSON.stringify({
      tables: this.tables,
      marker: this.marker,
      pass: this.pass,
    });
  }

  /** Every stored value of every listed column, with its entry and row. */
  stored() {
    return SECRET_COLUMNS.flatMap((entry) =>
      (this.tables[entry.model] ?? []).map((row) => ({
        entry,
        row,
        value: row[entry.column],
      })),
    );
  }
}

const start = (store: ISealedStore, env: Record<string, string | undefined>) =>
  new SealedStateService(store, env).atStart();

const refusalOf = async (
  store: ISealedStore,
  env: Record<string, string | undefined>,
): Promise<Error> => {
  try {
    await start(store, env);
  } catch (err) {
    return err as Error;
  }
  throw new Error('expected a refusal');
};

/** Every plain secret of `plainTables()`, to look for in what is said. */
const PLAIN_VALUES = [
  'sk-made-up-one',
  'sk-made-up-two',
  'made-up"}',
  'verifier-made-up',
  'ghp_made_up',
  'ghp_approved_made_up',
  'ap_made_up_one',
  'out-made-up',
  'xoxb-made-up',
];

describe.each([
  ['a run from source', SOURCE],
  ['a released build', RELEASED],
])('the sealed state at start, %s', (_build, build) => {
  describe('no key, database never sealed', () => {
    it('starts, and leaves every stored secret exactly as it was', async () => {
      const store = new FakeStore();
      const before = JSON.stringify(store.stored().map(({ value }) => value));

      const outcome = await start(store, { ...build });

      expect(outcome.sealed).toBe(false);
      expect(JSON.stringify(store.stored().map(({ value }) => value))).toBe(
        before,
      );
      expect(store.marker).toBeNull();
    });

    it('reports which kinds of secret are stored unsealed, by kind and name, never a value', async () => {
      const store = new FakeStore();

      const { lines } = await start(store, { ...build });

      expect(lines.map((l) => l.kind)).toEqual(
        lines.map(() => 'stored_secret_not_sealed'),
      );
      expect(lines.map((l) => l.name).sort()).toEqual(
        [
          'AgentEventDestination.botToken: 1 stored',
          'AgentPeer.outboundToken: 1 stored',
          'AgentPeer.token: 1 stored',
          'AssistantSettingPin.value: 1 stored',
          'LlmCredential.apiKey: 2 stored',
          'McpOauthState.codeVerifier: 1 stored',
          'McpServer.authValue: 1 stored',
          'Setting.value: 3 stored',
        ].sort(),
      );
      const said = JSON.stringify(lines);
      for (const value of PLAIN_VALUES) expect(said).not.toContain(value);
      expect(START_REPORT_KINDS.stored_secret_not_sealed).toContain(
        'RANCH_SECRETS_KEY',
      );
    });

    it('reports a bounded number of lines however many rows there are', async () => {
      const tables = plainTables();
      tables.Setting = Array.from({ length: 5000 }, (_, i) => ({
        id: `s${i}`,
        group: 'g',
        name: `n${i}`,
        value: `value-${i}`,
      }));
      tables.LlmCredential = Array.from({ length: 3000 }, (_, i) => ({
        id: `c${i}`,
        apiKey: `sk-made-up-${i}`,
      }));

      const { lines } = await start(new FakeStore(tables), { ...build });

      expect(lines.length).toBeLessThanOrEqual(SECRET_COLUMNS.length);
      expect(lines.map((l) => l.name)).toContain('Setting.value: 5000 stored');
    });

    it('says nothing about a column that holds nothing', async () => {
      const tables = plainTables();
      tables.LlmCredential = [];
      tables.McpServer = [{ id: 'm1', authValue: null }];

      const { lines } = await start(new FakeStore(tables), { ...build });

      const names = lines.map((l) => l.name).join('\n');
      expect(names).not.toContain('LlmCredential');
      expect(names).not.toContain('McpServer');
    });

    it('fills the hash of a pair credential, which the lookup needs without a key too, and nothing else', async () => {
      const store = new FakeStore();

      await start(store, { ...build });

      expect(store.tables.AgentPeer[0]).toEqual({
        id: 'p1',
        token: 'ap_made_up_one',
        tokenHash: sha('ap_made_up_one'),
        outboundToken: null,
      });
      expect(store.tables.AgentPeer[1].tokenHash).toBeNull();
      expect(store.writes).toEqual(['AgentPeer']);

      // And a second start has nothing left to fill.
      store.writes.length = 0;
      await start(store, { ...build });
      expect(store.writes).toEqual([]);
    });

    // Anyone who can save a secret can save text of the sealed form. Only a
    // record the pass wrote says "sealed"; text never does.
    it('starts on a stored value that only looks sealed, leaves it alone and says so in one line', async () => {
      const tables = plainTables();
      const lookalike = seal(
        'sealed elsewhere',
        keyOf(newKeyText()),
        'LlmCredential.apiKey',
      );
      tables.LlmCredential[0].apiKey = lookalike;
      tables.Setting[1].value =
        'enc:v1:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';
      tables.AgentPeer[0].token = lookalike;
      const store = new FakeStore(tables);

      const outcome = await start(store, { ...build });

      expect(outcome.sealed).toBe(false);
      expect(store.tables.LlmCredential[0].apiKey).toBe(lookalike);
      expect(store.marker).toBeNull();
      expect(store.pass).toBeNull();
      const looks = outcome.lines.filter(
        (l) => l.kind === 'stored_secret_looks_sealed',
      );
      expect(looks.map((l) => l.name).sort()).toEqual([
        'AgentPeer.token: 1 stored',
        'LlmCredential.apiKey: 1 stored',
        'Setting.value: 1 stored',
      ]);
      expect(JSON.stringify(outcome)).not.toContain(lookalike);
      // It is a stored value like the others: counted, and found by hash.
      expect(outcome.lines.map((l) => l.name)).toContain(
        'LlmCredential.apiKey: 2 stored',
      );
      expect(store.tables.AgentPeer[0].tokenHash).toBe(sha(lookalike));
      expect(START_REPORT_KINDS.stored_secret_looks_sealed).toContain(
        'RANCH_SECRETS_KEY',
      );
    });

    it('starts when the tables cannot be read, and says so in a warning', async () => {
      const store = new FakeStore();
      store.rows = () => Promise.reject(new Error('relation does not exist'));

      const outcome = await start(store, { ...build });

      expect(outcome.sealed).toBe(false);
      expect(outcome.lines).toEqual([]);
      expect(outcome.warnings.join(' ')).toContain('could not be checked');
    });

    it('refuses a sealed database without the key even when its tables cannot be read', async () => {
      const store = new FakeStore();
      store.marker = { sealedAt: new Date(), keyVersion: 1, keyCheck: 'x' };
      store.rows = () => Promise.reject(new Error('connection lost'));

      const refusal = await refusalOf(store, { ...build });

      expect(refusal.message).toContain('RANCH_SECRETS_KEY is not set');
    });

    it('refuses when the record of sealing cannot be read, unless its table is not there', async () => {
      const store = new FakeStore();
      store.readMarker = () => Promise.reject(new Error('connection lost'));

      const refusal = await refusalOf(store, { ...build });

      expect(refusal.message).toContain('could not be read');

      const fresh = new FakeStore();
      fresh.readMarker = () =>
        Promise.reject(Object.assign(new Error('no table'), { code: 'P2021' }));

      const outcome = await start(fresh, { ...build });

      expect(outcome.sealed).toBe(false);
      expect(outcome.warnings.join(' ')).toContain('could not be checked');
    });
  });

  describe('a key, database never sealed', () => {
    it('seals every stored secret, then records that it did', async () => {
      const store = new FakeStore();
      const keyText = newKeyText();
      const plain = store.stored().map(({ value }) => value);

      const outcome = await start(store, {
        ...build,
        RANCH_SECRETS_KEY: keyText,
      });

      expect(outcome.sealed).toBe(true);
      expect(outcome.lines).toEqual([]);
      const key = keyOf(keyText);
      store.stored().forEach(({ entry, row, value }, index) => {
        if (plain[index] === null) {
          expect(value).toBeNull();
          return;
        }
        expect(isSealed(value)).toBe(true);
        // Sealed for its own place, with the binding every reader uses.
        expect(open(value as string, key, secretBinding(entry, row)!)).toBe(
          plain[index],
        );
      });
      const stored = store.snapshot();
      for (const value of PLAIN_VALUES) expect(stored).not.toContain(value);
    });

    it('writes the marker last, and the marker proves the key', async () => {
      const store = new FakeStore();
      const keyText = newKeyText();

      await start(store, { ...build, RANCH_SECRETS_KEY: keyText });

      // A record first, so an interrupted pass is known for one; the
      // marker after the last row; the record of the pass goes after it.
      expect(store.writes[0]).toBe('pass');
      expect(store.writes.slice(-2)).toEqual(['marker', 'pass cleared']);
      expect(store.pass).toBeNull();
      expect(store.writes.filter((w) => w === 'marker')).toHaveLength(1);
      expect(store.marker?.keyVersion).toBe(1);
      expect(store.marker?.sealedAt).toBeInstanceOf(Date);
      expect(isSealed(store.marker?.keyCheck)).toBe(true);
      expect(store.snapshot()).not.toContain(keyText);
    });

    it('fills the hash of a pair credential from the plain value while it seals it', async () => {
      const store = new FakeStore();

      await start(store, { ...build, RANCH_SECRETS_KEY: newKeyText() });

      expect(store.tables.AgentPeer[0].tokenHash).toBe(sha('ap_made_up_one'));
      expect(store.tables.AgentPeer[1].tokenHash).toBeNull();
    });

    it('is safe to run twice: the second start writes nothing and leaves the same bytes', async () => {
      const store = new FakeStore();
      const env = { ...build, RANCH_SECRETS_KEY: newKeyText() };
      await start(store, env);
      const after = store.snapshot();
      store.writes.length = 0;

      const outcome = await start(store, env);

      expect(outcome.sealed).toBe(true);
      expect(store.writes).toEqual([]);
      expect(store.snapshot()).toBe(after);
    });

    it('seals a stored value that only looks sealed as the text it is', async () => {
      const tables = plainTables();
      const lookalike = seal(
        'sealed elsewhere',
        keyOf(newKeyText()),
        'LlmCredential.apiKey',
      );
      tables.LlmCredential[0].apiKey = lookalike;
      const store = new FakeStore(tables);
      const keyText = newKeyText();

      const outcome = await start(store, {
        ...build,
        RANCH_SECRETS_KEY: keyText,
      });

      expect(outcome.sealed).toBe(true);
      expect(outcome.lines).toEqual([]);
      expect(
        open(
          store.tables.LlmCredential[0].apiKey as string,
          keyOf(keyText),
          'LlmCredential.apiKey',
        ),
      ).toBe(lookalike);
    });

    it('an interrupted pass leaves its record, which is what says sealed', async () => {
      const store = new FakeStore();
      store.failOnWrite = 2;

      await expect(
        start(store, { ...build, RANCH_SECRETS_KEY: newKeyText() }),
      ).rejects.toThrow('connection lost');

      // Nothing sealed yet, and already no start without the key.
      expect(store.writes).toEqual(['pass']);
      expect(store.pass).not.toBeNull();
      expect(await refusalOf(store, { ...build })).toBeInstanceOf(
        SealedStateRefusal,
      );
    });

    it.each([1, 2, 5, 9, 11, 12, 13])(
      'is safe to be interrupted at write %i and run again: nothing is sealed twice',
      async (at) => {
        const store = new FakeStore();
        const keyText = newKeyText();
        const env = { ...build, RANCH_SECRETS_KEY: keyText };
        const plain = store.stored().map(({ value }) => value);
        store.failOnWrite = at;

        await expect(start(store, env)).rejects.toThrow('connection lost');
        // Interrupted before the end: no marker says the work is done.
        expect(store.marker).toBeNull();

        const outcome = await start(store, env);

        expect(outcome.sealed).toBe(true);
        expect(store.marker).not.toBeNull();
        expect(store.pass).toBeNull();
        store.stored().forEach(({ entry, row, value }, index) => {
          if (plain[index] === null) return;
          expect(
            open(value as string, keyOf(keyText), secretBinding(entry, row)!),
          ).toBe(plain[index]);
        });
      },
    );

    it('after an interrupted pass, refuses another key before it writes anything', async () => {
      const store = new FakeStore();
      store.failOnWrite = 4;
      await expect(
        start(store, { ...build, RANCH_SECRETS_KEY: newKeyText() }),
      ).rejects.toThrow('connection lost');
      const half = store.snapshot();
      store.writes.length = 0;

      const refusal = await refusalOf(store, {
        ...build,
        RANCH_SECRETS_KEY: newKeyText(),
      });

      expect(refusal).toBeInstanceOf(SealedStateRefusal);
      expect(refusal.message).toContain('RANCH_SECRETS_KEY');
      expect(store.writes).toEqual([]);
      expect(store.snapshot()).toBe(half);
    });

    it('after an interrupted pass, refuses a start without the key', async () => {
      const store = new FakeStore();
      store.failOnWrite = 4;
      await expect(
        start(store, { ...build, RANCH_SECRETS_KEY: newKeyText() }),
      ).rejects.toThrow('connection lost');
      store.writes.length = 0;

      const refusal = await refusalOf(store, { ...build });

      expect(refusal).toBeInstanceOf(SealedStateRefusal);
      expect(refusal.message).toContain('RANCH_SECRETS_KEY');
      expect(store.writes).toEqual([]);
    });
  });

  describe('database sealed', () => {
    async function sealedStore() {
      const store = new FakeStore();
      const keyText = newKeyText();
      await start(store, { ...build, RANCH_SECRETS_KEY: keyText });
      store.writes.length = 0;
      return { store, keyText, sealedBytes: store.snapshot() };
    }

    it('refuses to start without the key, names the setting and says nothing of the values', async () => {
      const { store, sealedBytes } = await sealedStore();

      const refusal = await refusalOf(store, { ...build });

      expect(refusal).toBeInstanceOf(SealedStateRefusal);
      expect(refusal.message).toContain('RANCH_SECRETS_KEY');
      expect(refusal.message).not.toContain('\n');
      for (const { value } of store.stored()) {
        if (typeof value === 'string') {
          expect(refusal.message).not.toContain(value);
        }
      }
      expect(store.writes).toEqual([]);
      expect(store.snapshot()).toBe(sealedBytes);
    });

    it('refuses to start without the key even when no secret is stored yet: the marker alone says sealed', async () => {
      const empty = Object.fromEntries(
        Object.keys(plainTables()).map((model) => [model, [] as Row[]]),
      );
      const store = new FakeStore(empty);
      await start(store, { ...build, RANCH_SECRETS_KEY: newKeyText() });
      expect(store.marker).not.toBeNull();

      const refusal = await refusalOf(store, { ...build });

      expect(refusal).toBeInstanceOf(SealedStateRefusal);
      expect(refusal.message).toContain('RANCH_SECRETS_KEY');
    });

    it('refuses to start with another key, before anything is written', async () => {
      const { store, sealedBytes } = await sealedStore();
      // What an older pod, or a hand in the database, left unsealed: the
      // wrong key must not seal it and leave two keys in one database.
      store.tables.LlmCredential.push({ id: 'c3', apiKey: 'sk-made-up-late' });
      const withLate = store.snapshot();

      const refusal = await refusalOf(store, {
        ...build,
        RANCH_SECRETS_KEY: newKeyText(),
      });

      expect(refusal).toBeInstanceOf(SealedStateRefusal);
      expect(refusal.message).toContain('RANCH_SECRETS_KEY');
      expect(refusal.message).toContain('not the key');
      expect(refusal.message).not.toContain('sk-made-up-late');
      expect(store.writes).toEqual([]);
      expect(store.snapshot()).toBe(withLate);
      expect(withLate).not.toBe(sealedBytes);
    });

    it('starts with its key, and seals a plain value an older pod left behind', async () => {
      const { store, keyText } = await sealedStore();
      store.tables.LlmCredential.push({ id: 'c3', apiKey: 'sk-made-up-late' });
      store.tables.AgentPeer.push({
        id: 'p3',
        token: 'ap_made_up_late',
        tokenHash: null,
        outboundToken: null,
      });

      const outcome = await start(store, {
        ...build,
        RANCH_SECRETS_KEY: keyText,
      });

      expect(outcome.sealed).toBe(true);
      const late = store.tables.LlmCredential[2].apiKey as string;
      expect(open(late, keyOf(keyText), 'LlmCredential.apiKey')).toBe(
        'sk-made-up-late',
      );
      const peer = store.tables.AgentPeer[2];
      expect(
        open(peer.token as string, keyOf(keyText), 'AgentPeer.token'),
      ).toBe('ap_made_up_late');
      expect(peer.tokenHash).toBe(sha('ap_made_up_late'));
      expect(store.writes).toEqual(['LlmCredential', 'AgentPeer']);
    });

    it('starts with its key and names a value that does not open where it lies, without touching it', async () => {
      const { store, keyText } = await sealedStore();
      // A sealed secret copied by hand into a setting the console shows.
      const moved = store.tables.Setting[0].value;
      store.tables.Setting[1].value = moved;
      const before = store.snapshot();

      const outcome = await start(store, {
        ...build,
        RANCH_SECRETS_KEY: keyText,
      });

      expect(outcome.sealed).toBe(true);
      expect(outcome.lines).toEqual([
        {
          kind: 'stored_secret_does_not_open',
          name: 'Setting.value: 1 stored',
        },
      ]);
      expect(store.snapshot()).toBe(before);
    });
  });
});

describe('the sealed state at start, a key that is not private', () => {
  const printed = PRINTED_SECRETS_KEYS[0].value;

  it('a run from source takes a printed key with a warning, and seals with it', async () => {
    const store = new FakeStore();

    const outcome = await start(store, { RANCH_SECRETS_KEY: printed });

    expect(outcome.sealed).toBe(true);
    expect(outcome.warnings).toHaveLength(1);
    expect(outcome.warnings[0]).toContain('RANCH_SECRETS_KEY');
    expect(outcome.warnings[0]).not.toContain(printed);
  });

  it('a released build refuses a printed key before it reads the database', async () => {
    const store = new FakeStore();

    const refusal = await refusalOf(store, {
      ...RELEASED,
      RANCH_SECRETS_KEY: printed,
    });

    expect(refusal).toBeInstanceOf(SecretsKeyRefusal);
    expect(refusal.message).toContain('RANCH_SECRETS_KEY');
    expect(store.reads).toBe(0);
    expect(store.writes).toEqual([]);
  });

  it.each([
    ['a run from source', SOURCE],
    ['a released build', RELEASED],
  ])(
    '%s refuses a value that is not a key, and reads nothing',
    async (_b, build) => {
      const store = new FakeStore();

      const refusal = await refusalOf(store, {
        ...build,
        RANCH_SECRETS_KEY: randomBytes(32).toString('hex'),
      });

      expect(refusal).toBeInstanceOf(SecretsKeyRefusal);
      expect(store.reads).toBe(0);
    },
  );
});

describe('going back: unseal', () => {
  it('opens every sealed value, removes the marker last, and leaves what was there before sealing', async () => {
    const store = new FakeStore();
    const original = JSON.stringify(store.stored().map(({ value }) => value));
    const keyText = newKeyText();
    await start(store, { RANCH_SECRETS_KEY: keyText });
    store.writes.length = 0;

    const result = await new SealedStateService(store, {
      RANCH_SECRETS_KEY: keyText,
    }).unseal({ write: true });

    expect(JSON.stringify(store.stored().map(({ value }) => value))).toBe(
      original,
    );
    expect(store.marker).toBeNull();
    expect(store.writes[store.writes.length - 1]).toBe('marker cleared');
    expect(result.opened).toBe(11);
    expect(result.written).toBe(true);
    // The hash a lookup needs stays.
    expect(store.tables.AgentPeer[0].tokenHash).toBe(sha('ap_made_up_one'));

    // And the installation then starts without a key, as one never sealed.
    const outcome = await start(store, {});
    expect(outcome.sealed).toBe(false);
  });

  it('on a database never sealed opens nothing, whatever a stored value looks like', async () => {
    const tables = plainTables();
    tables.LlmCredential[0].apiKey = seal(
      'sealed elsewhere',
      keyOf(newKeyText()),
      'LlmCredential.apiKey',
    );
    const store = new FakeStore(tables);
    const before = store.snapshot();

    const result = await new SealedStateService(store, {
      RANCH_SECRETS_KEY: newKeyText(),
    }).unseal({ write: true });

    expect(result.opened).toBe(0);
    expect(store.snapshot()).toBe(before);
  });

  it('goes back from a pass that never finished: its record goes last', async () => {
    const store = new FakeStore();
    const original = JSON.stringify(store.stored().map(({ value }) => value));
    const env = { RANCH_SECRETS_KEY: newKeyText() };
    store.failOnWrite = 5;
    await expect(start(store, env)).rejects.toThrow('connection lost');
    store.writes.length = 0;

    await new SealedStateService(store, env).unseal({ write: true });

    expect(JSON.stringify(store.stored().map(({ value }) => value))).toBe(
      original,
    );
    expect(store.pass).toBeNull();
    expect(store.writes[store.writes.length - 1]).toBe('pass cleared');
    expect((await start(store, {})).sealed).toBe(false);
  });

  it('only counts, and writes nothing, unless it is told to write', async () => {
    const store = new FakeStore();
    const keyText = newKeyText();
    await start(store, { RANCH_SECRETS_KEY: keyText });
    const sealedBytes = store.snapshot();
    store.writes.length = 0;

    const result = await new SealedStateService(store, {
      RANCH_SECRETS_KEY: keyText,
    }).unseal({ write: false });

    expect(result.opened).toBe(11);
    expect(result.written).toBe(false);
    expect(store.writes).toEqual([]);
    expect(store.snapshot()).toBe(sealedBytes);
  });

  it('refuses without the key and with another key, before anything is written', async () => {
    const store = new FakeStore();
    await start(store, { RANCH_SECRETS_KEY: newKeyText() });
    const sealedBytes = store.snapshot();
    store.writes.length = 0;

    for (const env of [{}, { RANCH_SECRETS_KEY: newKeyText() }]) {
      const refusal = await new SealedStateService(store, env)
        .unseal({ write: true })
        .then(
          () => null,
          (err: Error) => err,
        );
      expect(refusal).toBeInstanceOf(SealedStateRefusal);
      expect(refusal?.message).toContain('RANCH_SECRETS_KEY');
    }
    expect(store.writes).toEqual([]);
    expect(store.snapshot()).toBe(sealedBytes);
  });

  it('is safe to be interrupted and run again', async () => {
    const store = new FakeStore();
    const original = JSON.stringify(store.stored().map(({ value }) => value));
    const keyText = newKeyText();
    const env = { RANCH_SECRETS_KEY: keyText };
    await start(store, env);
    store.failOnWrite = 5;

    await expect(
      new SealedStateService(store, env).unseal({ write: true }),
    ).rejects.toThrow('connection lost');
    // Half open: the marker still says sealed, so nothing starts on it
    // without the key.
    expect(store.marker).not.toBeNull();

    await new SealedStateService(store, env).unseal({ write: true });

    expect(JSON.stringify(store.stored().map(({ value }) => value))).toBe(
      original,
    );
    expect(store.marker).toBeNull();
  });

  it('refuses to write while a value does not open, and names the column', async () => {
    const store = new FakeStore();
    const keyText = newKeyText();
    await start(store, { RANCH_SECRETS_KEY: keyText });
    store.tables.LlmCredential[0].apiKey = seal(
      'sealed elsewhere',
      keyOf(newKeyText()),
      'LlmCredential.apiKey',
    );
    store.writes.length = 0;

    const refusal = await new SealedStateService(store, {
      RANCH_SECRETS_KEY: keyText,
    })
      .unseal({ write: true })
      .then(
        () => null,
        (err: Error) => err,
      );

    expect(refusal).toBeInstanceOf(SealedStateRefusal);
    expect(refusal?.message).toContain('LlmCredential.apiKey');
    expect(store.writes).toEqual([]);
    expect(store.marker).not.toBeNull();
  });
});
