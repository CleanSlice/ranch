import { ForbiddenException } from '@nestjs/common';
import type { IFileGateway } from './file.gateway';
import {
  SECRET_STORES_NOTE_PATH,
  SECRET_STORE_REFUSAL,
} from './secretStorePaths';
import { WorkspaceFiles } from './workspaceFiles';

/**
 * RANCH-8, audit §2 (`agent/file:workspace-read-bypasses-writeOnly`): the
 * generic workspace file reader served the files that hold an agent's
 * stored secrets. `WorkspaceFiles` is what every caller-facing surface holds
 * now: secret stores are not listed, not read, not written, not deleted and
 * not exported, by any spelling of their path, for every caller.
 */

const MARK = 'LEAK-MARKER-ranch8';
const OBJECTS: Record<string, string> = {
  'notes.md': 'ordinary',
  'data/usage.json': '{}',
  'data/secrets/a1.json': MARK,
  'data/secrets/user-1.json': MARK,
  'data/channels/telegram.json': MARK,
  'data/channels/status.json': '{}',
  'data/channels.json': MARK,
  'browser-state/admin/default.json': MARK,
};

function gateway() {
  const calls: string[] = [];
  const at = new Date('2026-12-01T10:00:00Z');
  const raw = {
    list: jest.fn(async () =>
      Object.keys(OBJECTS).map((path) => ({
        path,
        size: OBJECTS[path].length,
        updatedAt: at,
        kind: 'text' as const,
        editable: true,
      })),
    ),
    listWithEtags: jest.fn(async () =>
      Object.keys(OBJECTS).map((path) => ({ path, size: 1, etag: 'e' })),
    ),
    read: jest.fn(async (_a: string, path: string) => {
      calls.push(`read ${path}`);
      return { path, content: OBJECTS[path] ?? '' };
    }),
    readRange: jest.fn(async (_a: string, path: string) => {
      calls.push(`readRange ${path}`);
      return { path, content: OBJECTS[path] ?? '' };
    }),
    streamRaw: jest.fn(async (_a: string, path: string) => {
      calls.push(`streamRaw ${path}`);
      return {};
    }),
    headEtag: jest.fn(async () => 'e'),
    wasWrittenByRanch: jest.fn(async () => true),
    save: jest.fn(async (_a: string, path: string) => {
      calls.push(`save ${path}`);
    }),
    saveRaw: jest.fn(async (_a: string, path: string) => {
      calls.push(`saveRaw ${path}`);
    }),
    putObjectRaw: jest.fn(async (_a: string, path: string) => {
      calls.push(`putObjectRaw ${path}`);
    }),
    delete: jest.fn(async (_a: string, path: string) => {
      calls.push(`delete ${path}`);
    }),
    deletePrefix: jest.fn(async (_a: string, path: string) => {
      calls.push(`deletePrefix ${path}`);
      return 3;
    }),
    exportZip: jest.fn(async () => ({
      filename: 'x.zip',
      buffer: Buffer.from(''),
    })),
  };
  return {
    files: new WorkspaceFiles(raw as unknown as IFileGateway),
    raw,
    calls,
  };
}

const SPELLINGS = [
  'data/secrets/a1.json',
  './data//Secrets/a1.json',
  'data\\secrets\\a1.json',
  'data%2Fsecrets%2Fa1.json',
  'DATA/CHANNELS/telegram.json',
  'data/channels.json',
  'browser-state/admin/default.json',
  'data/secrets/',
];

const refused = async (run: () => Promise<unknown>) => {
  const err = await run().catch((e: unknown) => e);
  return (
    err instanceof ForbiddenException && err.message === SECRET_STORE_REFUSAL
  );
};

describe('WorkspaceFiles: secret stores are write-only for every caller (FR-010, FR-011, FR-012)', () => {
  it('a list leaves them out, and says nothing of them', async () => {
    const { files } = gateway();
    const paths = (await files.list('a1')).map((n) => n.path);
    expect(paths).toEqual(['notes.md', 'data/usage.json']);
    const withEtags = (await files.listWithEtags('a1')).map((e) => e.path);
    expect(withEtags).toEqual(['notes.md', 'data/usage.json']);
  });

  it.each(SPELLINGS)(
    '%p is refused on every one-file method, before the storage is asked',
    async (path) => {
      const { files, calls } = gateway();
      expect(await refused(() => files.read('a1', path))).toBe(true);
      expect(await refused(() => files.readRange('a1', path, 0, 100))).toBe(
        true,
      );
      expect(await refused(() => files.streamRaw('a1', path))).toBe(true);
      expect(await refused(() => files.headEtag('a1', path))).toBe(true);
      expect(await refused(() => files.save('a1', path, '{}'))).toBe(true);
      expect(await refused(() => files.saveRaw('a1', path, '{}'))).toBe(true);
      expect(
        await refused(() => files.putObjectRaw('a1', path, Buffer.from(''))),
      ).toBe(true);
      expect(await refused(() => files.delete('a1', path))).toBe(true);
      expect(await refused(() => files.deletePrefix('a1', path))).toBe(true);
      expect(calls).toEqual([]);
    },
  );

  it('an ordinary file works as before', async () => {
    const { files, calls } = gateway();
    await files.read('a1', 'notes.md');
    await files.save('a1', 'notes.md', 'x');
    await files.delete('a1', 'notes.md');
    expect(calls).toEqual([
      'read notes.md',
      'save notes.md',
      'delete notes.md',
    ]);
  });

  it('deleting the folder `data` deletes the rest of it, file by file, and leaves the stores', async () => {
    const { files, calls, raw } = gateway();
    expect(await files.deletePrefix('a1', 'data')).toBe(1);
    expect(calls).toEqual(['delete data/usage.json']);
    expect(raw.deletePrefix).not.toHaveBeenCalled();
  });

  it('a folder that cannot hold a store is deleted in one go, as before', async () => {
    const { files, calls } = gateway();
    expect(await files.deletePrefix('a1', 'skills/x')).toBe(3);
    expect(calls).toEqual(['deletePrefix skills/x']);
  });

  it('an export asks the storage to skip the stores and leave the note', async () => {
    const { files, raw } = gateway();
    await files.exportZip('a1', ['data']);
    const [, paths, opts] = raw.exportZip.mock.calls[0] as unknown as [
      string,
      string[],
      { skip: (p: string) => boolean; note: { path: string } },
    ];
    expect(paths).toEqual(['data']);
    expect(opts.note.path).toBe(SECRET_STORES_NOTE_PATH);
    expect(Object.keys(OBJECTS).filter((p) => !opts.skip(p))).toEqual([
      'notes.md',
      'data/usage.json',
    ]);
  });
});

/**
 * Chat attachments sit under the agent's prefix and do not travel with an
 * export (RANCH-79): an archive is loaded back through the workspace path,
 * which cannot write what an upload records, so a copy made from one would
 * be a file the attachment route does not serve.
 */
describe('WorkspaceFiles: an export leaves chat attachments out', () => {
  it('asks the storage to leave them out, with no note, whatever was selected', async () => {
    for (const selection of [undefined, ['data'], ['data/attachments']]) {
      const { files, raw } = gateway();
      await files.exportZip('a1', selection);
      const [, , opts] = raw.exportZip.mock.calls[0] as unknown as [
        string,
        string[] | undefined,
        { skip: (p: string) => boolean; omit: (p: string) => boolean },
      ];
      const paths = [
        'notes.md',
        'data/usage.json',
        'data/attachments/0b53c9a4-7f4e-4bb1-a6b1-6a1f2f9c8f21',
        'data/attachments/anything-else',
        'data/attachments.md',
        'workspace/data/attachments/kept.txt',
      ];
      expect(paths.filter((p) => !opts.omit(p))).toEqual([
        'notes.md',
        'data/usage.json',
        'data/attachments.md',
        'workspace/data/attachments/kept.txt',
      ]);
      // Left out quietly: the note is about stored secrets only.
      expect(paths.filter((p) => opts.skip(p))).toEqual([]);
    }
  });
});
