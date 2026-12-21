import { randomBytes } from 'crypto';
import {
  SealedStateService,
  type ISealedMarker,
  type ISealedStore,
} from '#/setup/startChecks/sealedState.service';
import { isSealed } from '#/setup/prisma/secretColumns/secretEnvelope';
import { parseUnsealArgs, runUnseal } from './run';

/**
 * A made-up key: the characters 0123456789abcdef twice, in base64. It is on
 * the list of values printed in the repository, so a released build would
 * refuse to start on it; here it stands in for the key of a run from source.
 */
const KEY = 'MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY=';
const OTHER_KEY = randomBytes(32).toString('base64');

type Row = Record<string, unknown>;

class FakeStore implements ISealedStore {
  marker: ISealedMarker | null = null;
  tables: Record<string, Row[]> = {
    LlmCredential: [{ id: 'c1', apiKey: 'sk-made-up-one' }],
    Setting: [
      {
        id: 's1',
        group: 'integrations',
        name: 'github_pat',
        value: 'ghp_made_up',
      },
    ],
    AgentPeer: [
      { id: 'p1', token: 'ap_made_up', tokenHash: null, outboundToken: null },
    ],
  };
  writes = 0;

  // eslint-disable-next-line @typescript-eslint/require-await
  async rows(model: string, columns: readonly string[]) {
    return (this.tables[model] ?? []).map((row) => ({
      key: { id: row.id },
      values: Object.fromEntries(columns.map((c) => [c, row[c]])),
    }));
  }
  // eslint-disable-next-line @typescript-eslint/require-await
  async write(model: string, key: Row, unchanged: Row, data: Row) {
    const row = (this.tables[model] ?? []).find((r) =>
      Object.entries({ ...key, ...unchanged }).every(([k, v]) => r[k] === v),
    );
    if (!row) return false;
    Object.assign(row, data);
    this.writes += 1;
    return true;
  }
  // eslint-disable-next-line @typescript-eslint/require-await
  async readMarker() {
    return this.marker;
  }
  // eslint-disable-next-line @typescript-eslint/require-await
  async writeMarker(marker: ISealedMarker) {
    this.marker = marker;
  }
  // eslint-disable-next-line @typescript-eslint/require-await
  async clearMarker() {
    this.marker = null;
  }
  pass: ISealedMarker | null = null;
  // eslint-disable-next-line @typescript-eslint/require-await
  async readPass() {
    return this.pass;
  }
  // eslint-disable-next-line @typescript-eslint/require-await
  async writePass(pass: ISealedMarker) {
    this.pass = pass;
  }
  // eslint-disable-next-line @typescript-eslint/require-await
  async clearPass() {
    this.pass = null;
  }
  secrets(): unknown[] {
    return [
      this.tables.LlmCredential[0].apiKey,
      this.tables.Setting[0].value,
      this.tables.AgentPeer[0].token,
    ];
  }
}

async function sealedStore(): Promise<FakeStore> {
  const store = new FakeStore();
  await new SealedStateService(store, { RANCH_SECRETS_KEY: KEY }).atStart();
  store.writes = 0;
  return store;
}

async function run(store: FakeStore, argv: string[], env: Row) {
  const said: string[] = [];
  const code = await runUnseal(
    argv,
    env as Record<string, string>,
    store,
    (line) => said.push(line),
  );
  return { code, said: said.join('\n') };
}

const PLAIN = ['sk-made-up-one', 'ghp_made_up', 'ap_made_up'];

describe('unsealSecrets', () => {
  it('reads its arguments: a dry run unless told to write, and nothing else', () => {
    expect(parseUnsealArgs([])).toEqual({ write: false });
    expect(parseUnsealArgs(['--write'])).toEqual({ write: true });
    expect(() => parseUnsealArgs(['--delete'])).toThrow(
      'unknown flag --delete',
    );
  });

  it('by default says what it would open, per column, and changes nothing', async () => {
    const store = await sealedStore();
    const before = JSON.stringify(store.tables);

    const { code, said } = await run(store, [], { RANCH_SECRETS_KEY: KEY });

    expect(code).toBe(0);
    expect(said).toContain('LlmCredential.apiKey: 1');
    expect(said).toContain('Setting.value: 1');
    expect(said).toContain('AgentPeer.token: 1');
    expect(said).toContain('--write');
    expect(store.writes).toBe(0);
    expect(JSON.stringify(store.tables)).toBe(before);
    expect(store.marker).not.toBeNull();
  });

  it('with --write opens every sealed value and removes the marker', async () => {
    const store = await sealedStore();
    expect(store.secrets().every((value) => isSealed(value))).toBe(true);

    const { code, said } = await run(store, ['--write'], {
      RANCH_SECRETS_KEY: KEY,
    });

    expect(code).toBe(0);
    expect(store.secrets()).toEqual(PLAIN);
    expect(store.marker).toBeNull();
    // What an operator must do next is part of what it says.
    expect(said).toContain('RANCH_SECRETS_KEY');
    expect(said).toMatch(/remove|take .* out/i);
  });

  it('never prints a value, sealed or plain, nor the key', async () => {
    const store = await sealedStore();
    const sealedBefore = store.secrets() as string[];

    const dry = await run(store, [], { RANCH_SECRETS_KEY: KEY });
    const wet = await run(store, ['--write'], { RANCH_SECRETS_KEY: KEY });

    for (const text of [dry.said, wet.said]) {
      for (const value of [...PLAIN, ...sealedBefore, KEY]) {
        expect(text).not.toContain(value);
      }
    }
  });

  it('refuses without the key and with another key: exit 1, one line that names the setting, nothing written', async () => {
    const store = await sealedStore();
    const before = JSON.stringify(store.tables);

    for (const env of [{}, { RANCH_SECRETS_KEY: OTHER_KEY }]) {
      const { code, said } = await run(store, ['--write'], env);
      expect(code).toBe(1);
      expect(said).toContain('RANCH_SECRETS_KEY');
      expect(said).not.toContain(OTHER_KEY);
    }
    expect(store.writes).toBe(0);
    expect(JSON.stringify(store.tables)).toBe(before);
    expect(store.marker).not.toBeNull();
  });

  it('refuses a flag it does not know before it reads anything', async () => {
    const store = await sealedStore();
    store.rows = () => Promise.reject(new Error('must not be read'));

    const { code, said } = await run(store, ['--force'], {
      RANCH_SECRETS_KEY: KEY,
    });

    expect(code).toBe(1);
    expect(said).toContain('unknown flag --force');
  });

  it('on a database that was never sealed finds nothing and says so', async () => {
    const store = new FakeStore();

    const { code, said } = await run(store, ['--write'], {
      RANCH_SECRETS_KEY: KEY,
    });

    expect(code).toBe(0);
    expect(said).toMatch(/no sealed value/i);
    expect(store.secrets()).toEqual(PLAIN);
  });
});
