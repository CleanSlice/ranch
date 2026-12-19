import * as unzipper from 'unzipper';
import { S3FileGateway } from './file.gateway';
import { ISettingGateway } from '#/setting/domain';
import {
  SECRET_STORES_NOTE,
  SECRET_STORES_NOTE_PATH,
  isSecretStorePath,
} from '../domain/secretStorePaths';

/**
 * RANCH-8, audit §2: an export leaves the secret stores out without reading
 * them, and says so in the archive. The S3 client is a stand-in holding a
 * planted marker in each store.
 */

interface ISendCmd {
  constructor: { name: string };
  input: Record<string, unknown>;
}

const MARK = 'LEAK-MARKER-ranch8';

function buildGateway(objects: Record<string, string>) {
  const read: string[] = [];
  const send = jest.fn((cmd: ISendCmd) => {
    const name = cmd.constructor.name;
    if (name === 'ListObjectsV2Command') {
      return Promise.resolve({
        Contents: Object.keys(objects).map((k) => ({ Key: `agents/a1/${k}` })),
      });
    }
    if (name === 'GetObjectCommand') {
      const key = String(cmd.input.Key).slice('agents/a1/'.length);
      read.push(key);
      return Promise.resolve({
        Body: {
          transformToByteArray: () =>
            Promise.resolve(new Uint8Array(Buffer.from(objects[key] ?? ''))),
        },
      });
    }
    return Promise.resolve({});
  });
  const gateway = new S3FileGateway({} as unknown as ISettingGateway);
  jest
    .spyOn(gateway as unknown as { connect: () => Promise<unknown> }, 'connect')
    .mockResolvedValue({ client: { send }, bucket: 'b' });
  return { gateway, read };
}

async function entriesOf(buffer: Buffer): Promise<Record<string, string>> {
  const dir = await unzipper.Open.buffer(buffer);
  const out: Record<string, string> = {};
  for (const file of dir.files) {
    out[file.path] = (await file.buffer()).toString('utf-8');
  }
  return out;
}

const NOTE = { path: SECRET_STORES_NOTE_PATH, content: SECRET_STORES_NOTE };

describe('S3FileGateway.exportZip with a skip rule (RANCH-8)', () => {
  const objects = {
    'notes.md': 'ordinary',
    'data/usage.json': '{}',
    'data/secrets/a1.json': `{"API_KEY":"${MARK}"}`,
    'data/channels/telegram.json': `{"botToken":"${MARK}"}`,
    'data/channels.json': `{"telegram":{"botToken":"${MARK}"}}`,
    'browser-state/admin/default.json': `{"cookies":["${MARK}"]}`,
  };

  it('leaves every secret store out, unread, and adds the note', async () => {
    const { gateway, read } = buildGateway(objects);
    const { buffer, skipped } = await gateway.exportZip('a1', undefined, {
      skip: isSecretStorePath,
      note: NOTE,
    });
    const entries = await entriesOf(buffer);
    expect(Object.keys(entries).sort()).toEqual(
      [SECRET_STORES_NOTE_PATH, 'data/usage.json', 'notes.md'].sort(),
    );
    expect(JSON.stringify(entries)).not.toContain(MARK);
    expect(entries[SECRET_STORES_NOTE_PATH]).toBe(SECRET_STORES_NOTE);
    expect(skipped).toBe(4);
    expect(read.some((k) => isSecretStorePath(k))).toBe(false);
  });

  it('a selection of `data` keeps the rest of the folder', async () => {
    const { gateway } = buildGateway(objects);
    const { buffer } = await gateway.exportZip('a1', ['data'], {
      skip: isSecretStorePath,
      note: NOTE,
    });
    const entries = await entriesOf(buffer);
    expect(Object.keys(entries).sort()).toEqual(
      [SECRET_STORES_NOTE_PATH, 'data/usage.json'].sort(),
    );
  });

  it('no note when nothing was left out', async () => {
    const { gateway } = buildGateway({ 'notes.md': 'x' });
    const { buffer, skipped } = await gateway.exportZip('a1', undefined, {
      skip: isSecretStorePath,
      note: NOTE,
    });
    expect(Object.keys(await entriesOf(buffer))).toEqual(['notes.md']);
    expect(skipped).toBe(0);
  });

  it('a workspace of nothing but secret stores is an archive with the note, not an error', async () => {
    const { gateway } = buildGateway({ 'data/secrets/a1.json': MARK });
    const { buffer } = await gateway.exportZip('a1', undefined, {
      skip: isSecretStorePath,
      note: NOTE,
    });
    expect(Object.keys(await entriesOf(buffer))).toEqual([
      SECRET_STORES_NOTE_PATH,
    ]);
  });

  it('without a rule it exports everything, as before', async () => {
    const { gateway } = buildGateway(objects);
    const { buffer } = await gateway.exportZip('a1');
    expect(Object.keys(await entriesOf(buffer))).toHaveLength(6);
  });
});

describe('S3FileGateway.exportZip with an omit rule (RANCH-79)', () => {
  const ATTACHMENT = 'data/attachments/0b53c9a4-7f4e-4bb1-a6b1-6a1f2f9c8f21';
  const objects = {
    'notes.md': 'ordinary',
    [ATTACHMENT]: 'PNG BYTES',
    'data/secrets/a1.json': `{"API_KEY":"${MARK}"}`,
  };
  const omit = (path: string) => path.startsWith('data/attachments/');

  it('leaves the entries out, unread, and does not count them as skipped', async () => {
    const { gateway, read } = buildGateway(objects);
    const { buffer, skipped } = await gateway.exportZip('a1', undefined, {
      omit,
      skip: isSecretStorePath,
      note: NOTE,
    });
    const entries = await entriesOf(buffer);
    expect(Object.keys(entries).sort()).toEqual(
      [SECRET_STORES_NOTE_PATH, 'notes.md'].sort(),
    );
    expect(skipped).toBe(1);
    expect(read).toEqual(['notes.md']);
  });

  it('adds no note when the omitted entries are all that was left out', async () => {
    const { gateway } = buildGateway({
      'notes.md': 'x',
      [ATTACHMENT]: 'PNG BYTES',
    });
    const { buffer, skipped } = await gateway.exportZip('a1', undefined, {
      omit,
      skip: isSecretStorePath,
      note: NOTE,
    });
    expect(Object.keys(await entriesOf(buffer))).toEqual(['notes.md']);
    expect(skipped).toBe(0);
  });

  it('leaves them out of a selection that names their folder', async () => {
    const { gateway, read } = buildGateway(objects);
    const { buffer } = await gateway.exportZip('a1', ['data/attachments'], {
      omit,
    });
    expect(Object.keys(await entriesOf(buffer))).toEqual([]);
    expect(read).toEqual([]);
  });
});
