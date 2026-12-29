import { BadRequestException } from '@nestjs/common';
import * as JSZip from 'jszip';
import { etagChecksum } from './etagChecksum';
import { IFileGateway } from './file.gateway';
import { IMPORT_MAX_ENTRIES } from './file.limits';
import { IArchiveEntry } from './import.types';
import {
  ACCESS_STORE_SKIP_REASON,
  WorkspaceArchiveService,
} from './workspaceArchive.service';
import { WorkspaceFiles } from './workspaceFiles';

/** The service over a stub gateway, through the facade production uses. */
const archiveOver = (files: IFileGateway) =>
  new WorkspaceArchiveService(new WorkspaceFiles(files));

// ── helpers ─────────────────────────────────────────────────────

type Files = Record<string, string | Buffer>;

async function zipOf(
  files: Files,
  tweak?: (zip: JSZip) => void,
): Promise<Buffer> {
  const zip = new JSZip();
  for (const [path, body] of Object.entries(files)) zip.file(path, body);
  tweak?.(zip);
  return zip.generateAsync({ type: 'nodebuffer', platform: 'UNIX' });
}

interface Stored {
  path: string;
  size: number;
  etag: string;
}

function fakeGateway(stored: Stored[] = []) {
  const puts: string[] = [];
  const deletes: string[] = [];
  const failing = new Set<string>();
  const gateway = {
    listWithEtags: jest.fn(async () => stored),
    putObjectRaw: jest.fn(async (_a: string, path: string) => {
      if (failing.has(path)) throw new Error(`boom ${path}`);
      puts.push(path);
    }),
    delete: jest.fn(async (_a: string, path: string) => {
      deletes.push(path);
    }),
  } as unknown as IFileGateway;
  return { gateway, puts, deletes, failing };
}

const entry = (path: string, body: string): IArchiveEntry => ({
  path,
  size: Buffer.byteLength(body),
  etagChecksum: etagChecksum(body),
  bytes: Buffer.from(body),
});

// ── validate ────────────────────────────────────────────────────

describe('WorkspaceArchiveService.validate', () => {
  const service = archiveOver(fakeGateway().gateway);

  it('reads every file entry with its size and checksum', async () => {
    const zip = await zipOf({ 'SOUL.md': 'hi', 'skills/run.py': 'print(1)' });
    const { entries, wrapperStripped } = await service.validate(zip);
    expect(wrapperStripped).toBeNull();
    expect(entries.map((e) => e.path).sort()).toEqual([
      'SOUL.md',
      'skills/run.py',
    ]);
    const soul = entries.find((e) => e.path === 'SOUL.md')!;
    expect(soul.size).toBe(2);
    expect(soul.etagChecksum).toBe('49f68a5c8493ec2c0bf489821c21fc3b');
    expect(soul.bytes.toString()).toBe('hi');
  });

  it('strips a single wrapping folder', async () => {
    const zip = await zipOf({
      'agent-x/SOUL.md': 'a',
      'agent-x/memory/2026.md': 'b',
    });
    const { entries, wrapperStripped } = await service.validate(zip);
    expect(wrapperStripped).toBe('agent-x');
    expect(entries.map((e) => e.path).sort()).toEqual([
      'SOUL.md',
      'memory/2026.md',
    ]);
  });

  it('does not strip when a root file sits beside the folder', async () => {
    const zip = await zipOf({ 'data/x.md': 'a', 'SOUL.md': 'b' });
    const { entries, wrapperStripped } = await service.validate(zip);
    expect(wrapperStripped).toBeNull();
    expect(entries.map((e) => e.path).sort()).toEqual(['SOUL.md', 'data/x.md']);
  });

  it('never treats a workspace folder as a wrapper', async () => {
    const zip = await zipOf({
      'skills/a/SKILL.md': 'a',
      'skills/b/SKILL.md': 'b',
    });
    const { entries, wrapperStripped } = await service.validate(zip);
    expect(wrapperStripped).toBeNull();
    expect(entries.map((e) => e.path).sort()).toEqual([
      'skills/a/SKILL.md',
      'skills/b/SKILL.md',
    ]);
  });

  it('does not strip when two top-level folders exist', async () => {
    const zip = await zipOf({ 'data/x.md': 'a', 'memory/y.md': 'b' });
    const { wrapperStripped } = await service.validate(zip);
    expect(wrapperStripped).toBeNull();
  });

  it('skips directory entries instead of refusing them', async () => {
    const zip = await zipOf({ 'data/x.md': 'a' }, (z) => z.folder('empty'));
    const { entries } = await service.validate(zip);
    expect(entries.map((e) => e.path)).toEqual(['data/x.md']);
  });

  it('refuses something that is not a zip', async () => {
    await expect(service.validate(Buffer.from('nope'))).rejects.toThrow(
      /not a zip/,
    );
  });

  it('refuses an empty archive', async () => {
    const zip = await zipOf({});
    await expect(service.validate(zip)).rejects.toThrow(/no files/);
  });

  it('refuses path traversal and names the entry', async () => {
    const zip = await zipOf({ '../evil.md': 'x' });
    await expect(service.validate(zip)).rejects.toThrow(/traversal.*evil\.md/);
  });

  it('refuses an absolute path', async () => {
    const zip = await zipOf({ '/etc/passwd': 'x' });
    await expect(service.validate(zip)).rejects.toThrow(/absolute/);
  });

  it('refuses a drive-letter path', async () => {
    const zip = await zipOf({ 'C:\\win\\x.md': 'x' });
    await expect(service.validate(zip)).rejects.toThrow(/absolute/);
  });

  it('normalises backslashes', async () => {
    const zip = await zipOf({ 'data\\notes.md': 'x' });
    const { entries } = await service.validate(zip);
    expect(entries[0].path).toBe('data/notes.md');
  });

  it('refuses paths that differ only by case', async () => {
    const zip = await zipOf({ 'SOUL.md': 'a', 'soul.md': 'b' });
    await expect(service.validate(zip)).rejects.toThrow(/differ only by case/);
  });

  it('refuses a symbolic link', async () => {
    const zip = await zipOf({ 'data/x.md': 'a' }, (z) => {
      z.file('link', 'target', { unixPermissions: 0o120777 });
    });
    await expect(service.validate(zip)).rejects.toThrow(/symbolic link.*link/);
  });

  it('refuses too many entries', async () => {
    const files: Files = {};
    for (let i = 0; i <= IMPORT_MAX_ENTRIES; i++) files[`f${i}.txt`] = '';
    const zip = await zipOf(files);
    await expect(service.validate(zip)).rejects.toThrow(/too many entries/);
  }, 30_000);

  it('refuses an archive over the compressed limit without parsing it', async () => {
    const big = Buffer.alloc(100 * 1024 * 1024 + 1);
    await expect(service.validate(big)).rejects.toThrow(/exceeds/);
  });

  it('refuses an entry over the per-file limit', async () => {
    const zip = await zipOf({ 'big.bin': Buffer.alloc(25 * 1024 * 1024 + 1) });
    await expect(service.validate(zip)).rejects.toThrow(/big\.bin exceeds/);
  }, 60_000);

  it('throws BadRequestException, never a bare error', async () => {
    const zip = await zipOf({ '../x': 'x' });
    await expect(service.validate(zip)).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });
});

// ── plan ────────────────────────────────────────────────────────

describe('WorkspaceArchiveService.plan', () => {
  const stored: Stored[] = [
    { path: 'SOUL.md', size: 4, etag: etagChecksum('same') },
    { path: 'agent.config.json', size: 2, etag: etagChecksum('{}') },
    { path: 'workspace/old.txt', size: 3, etag: etagChecksum('old') },
    {
      path: 'data/sessions/bridle:admin.jsonl',
      size: 3,
      etag: etagChecksum('log'),
    },
    { path: 'workspace/multi.bin', size: 9, etag: 'abc-2' },
  ];
  const entries: IArchiveEntry[] = [
    entry('SOUL.md', 'same'),
    entry('agent.config.json', '{"a":1}'),
    entry('skills/new.py', 'print()'),
    entry('data/sessions/bridle:admin.jsonl', 'other'),
    entry('sessions/x.jsonl', 'y'),
    entry('workspace/multi.bin', 'whatever!'),
  ];

  it('classifies add / change / unchanged / skip in merge mode', async () => {
    const { gateway } = fakeGateway(stored);
    const service = archiveOver(gateway);
    const plan = await service.plan(
      'a1',
      entries,
      { mode: 'merge', includeSessions: false },
      { importId: 'imp', wrapperStripped: 'wrap' },
    );
    const by = Object.fromEntries(plan.entries.map((e) => [e.path, e.action]));
    expect(by).toEqual({
      'SOUL.md': 'unchanged',
      'agent.config.json': 'change',
      'skills/new.py': 'add',
      'data/sessions/bridle:admin.jsonl': 'skip',
      'sessions/x.jsonl': 'skip',
      'workspace/multi.bin': 'change',
    });
    expect(plan.counts).toEqual({
      add: 1,
      change: 2,
      unchanged: 1,
      remove: 0,
      skip: 2,
    });
    expect(plan.totalBytes).toBe(
      Buffer.byteLength('{"a":1}') +
        Buffer.byteLength('print()') +
        Buffer.byteLength('whatever!'),
    );
    expect(plan.importId).toBe('imp');
    expect(plan.wrapperStripped).toBe('wrap');
    expect(plan.mode).toBe('merge');
    expect(plan.more).toBe(0);
    expect(plan.warnings).toEqual([
      '1 file use multipart ETags — treated as changed',
    ]);
  });

  it('includes session files when asked', async () => {
    const service = archiveOver(fakeGateway(stored).gateway);
    const plan = await service.plan('a1', entries, {
      mode: 'merge',
      includeSessions: true,
    });
    const by = Object.fromEntries(plan.entries.map((e) => [e.path, e.action]));
    expect(by['data/sessions/bridle:admin.jsonl']).toBe('change');
    expect(by['sessions/x.jsonl']).toBe('add');
    expect(plan.counts.skip).toBe(0);
  });

  it('lists removals in replace mode, sparing runtime state unless included', async () => {
    const service = archiveOver(fakeGateway(stored).gateway);
    const plan = await service.plan('a1', entries, {
      mode: 'replace',
      includeSessions: false,
    });
    const removes = plan.entries
      .filter((e) => e.action === 'remove')
      .map((e) => e.path);
    expect(removes).toEqual(['workspace/old.txt']);
    expect(plan.counts.remove).toBe(1);
  });

  it('never removes in merge mode', async () => {
    const service = archiveOver(fakeGateway(stored).gateway);
    const plan = await service.plan('a1', entries, {
      mode: 'merge',
      includeSessions: false,
    });
    expect(plan.entries.some((e) => e.action === 'remove')).toBe(false);
  });

  it('lists the gateway once per plan', async () => {
    const { gateway } = fakeGateway(stored);
    const service = archiveOver(gateway);
    await service.plan('a1', entries, {
      mode: 'merge',
      includeSessions: false,
    });
    // eslint-disable-next-line @typescript-eslint/unbound-method -- jest mock behind the typed gateway
    expect(gateway.listWithEtags).toHaveBeenCalledTimes(1);
  });
});

// ── apply ───────────────────────────────────────────────────────

describe('WorkspaceArchiveService.apply', () => {
  const stored: Stored[] = [
    { path: 'SOUL.md', size: 4, etag: etagChecksum('same') },
    { path: 'workspace/old.txt', size: 3, etag: etagChecksum('old') },
  ];
  const entries: IArchiveEntry[] = [
    entry('SOUL.md', 'same'),
    entry('skills/new.py', 'print()'),
    entry('memory/a.md', 'a'),
    entry('sessions/x.jsonl', 'y'),
  ];

  it('writes add/change, skips unchanged and sessions, removes in replace mode', async () => {
    const { gateway, puts, deletes } = fakeGateway(stored);
    const service = archiveOver(gateway);
    const plan = await service.plan(
      'a1',
      entries,
      { mode: 'replace', includeSessions: false },
      { importId: 'imp' },
    );
    const result = await service.apply('a1', entries, plan);
    expect(puts.sort()).toEqual(['memory/a.md', 'skills/new.py']);
    expect(deletes).toEqual(['workspace/old.txt']);
    expect(result).toEqual({
      importId: 'imp',
      mode: 'replace',
      written: 2,
      removed: 1,
      skipped: 1,
      failed: [],
      restartRequired: false,
    });
  });

  it('records a failing put instead of throwing', async () => {
    const { gateway, puts, failing } = fakeGateway(stored);
    failing.add('skills/new.py');
    const service = archiveOver(gateway);
    const plan = await service.plan('a1', entries, {
      mode: 'merge',
      includeSessions: false,
    });
    const result = await service.apply('a1', entries, plan);
    expect(puts).toEqual(['memory/a.md']);
    expect(result.written).toBe(1);
    expect(result.failed).toEqual([
      { path: 'skills/new.py', reason: 'boom skills/new.py' },
    ]);
  });

  it('writes nothing for an all-unchanged merge', async () => {
    const { gateway, puts, deletes } = fakeGateway(stored);
    const service = archiveOver(gateway);
    const only = [entry('SOUL.md', 'same')];
    const plan = await service.plan('a1', only, {
      mode: 'merge',
      includeSessions: false,
    });
    const result = await service.apply('a1', only, plan);
    expect(puts).toEqual([]);
    expect(deletes).toEqual([]);
    expect(result.written).toBe(0);
  });

  // ── CLEAN-192: files stage guard ───────────────────────────────

  it('refuses a row whose ETag moved since the preview and writes the rest', async () => {
    const { gateway, puts } = fakeGateway(stored);
    const service = archiveOver(gateway);
    const files = [
      entry('workspace/old.txt', 'newer'),
      entry('memory/a.md', 'a'),
    ];
    const plan = await service.plan('a1', files, {
      mode: 'merge',
      includeSessions: false,
    });
    const result = await service.apply('a1', files, plan, {
      'workspace/old.txt': 'someone-else-wrote-this',
      'memory/a.md': null,
    });
    expect(puts).toEqual(['memory/a.md']);
    expect(result.written).toBe(1);
    expect(result.failed).toEqual([
      { path: 'workspace/old.txt', reason: 'changed since previewed' },
    ]);
  });

  it('refuses a row planned as new that exists by now', async () => {
    const { gateway, puts } = fakeGateway(stored);
    const service = archiveOver(gateway);
    const files = [entry('workspace/old.txt', 'newer')];
    const plan = await service.plan('a1', files, {
      mode: 'merge',
      includeSessions: false,
    });
    const result = await service.apply('a1', files, plan, {
      'workspace/old.txt': null,
    });
    expect(puts).toEqual([]);
    expect(result.failed[0].reason).toBe('changed since previewed');
  });

  it('writes when the guard matches, and ignores paths the guard does not name', async () => {
    const { gateway, puts } = fakeGateway(stored);
    const service = archiveOver(gateway);
    const files = [
      entry('workspace/old.txt', 'newer'),
      entry('memory/a.md', 'a'),
    ];
    const plan = await service.plan('a1', files, {
      mode: 'merge',
      includeSessions: false,
    });
    const result = await service.apply('a1', files, plan, {
      'workspace/old.txt': etagChecksum('old'),
    });
    expect(puts.sort()).toEqual(['memory/a.md', 'workspace/old.txt']);
    expect(result.failed).toEqual([]);
  });
});

describe('WorkspaceArchiveService.validate without wrapper stripping (CLEAN-192)', () => {
  const service = archiveOver(fakeGateway().gateway);

  it('keeps a shared custom folder when told not to strip', async () => {
    const zip = await zipOf({ 'notes/a.md': 'a', 'notes/b.md': 'b' });
    const stripped = await service.validate(zip);
    expect(stripped.wrapperStripped).toBe('notes');
    const kept = await service.validate(zip, { stripWrapper: false });
    expect(kept.wrapperStripped).toBeNull();
    expect(kept.entries.map((e) => e.path).sort()).toEqual([
      'notes/a.md',
      'notes/b.md',
    ]);
  });
});

// ── secret stores (RANCH-8) ─────────────────────────────────────

/**
 * An export leaves an agent's secret stores out (they are write-only), so
 * an import must neither write one from an archive nor remove an existing
 * one in replace mode: otherwise "export, then replace-import" would wipe
 * the bot token and every secret of the agent it was meant to restore.
 */
describe('WorkspaceArchiveService and the secret stores (RANCH-8)', () => {
  const STORED: Stored[] = [
    { path: 'notes.md', size: 2, etag: etagChecksum('hi') },
    { path: 'data/secrets/a1.json', size: 9, etag: 'e1' },
    { path: 'data/channels/telegram.json', size: 9, etag: 'e2' },
    { path: 'data/channels.json', size: 9, etag: 'e3' },
    { path: 'browser-state/admin/default.json', size: 9, etag: 'e4' },
  ];

  it('skips archive entries under a secret store, with the reason, in any mode', async () => {
    const { gateway } = fakeGateway(STORED);
    const service = archiveOver(gateway);
    for (const mode of ['merge', 'replace'] as const) {
      const plan = await service.plan(
        'a1',
        [
          entry('notes.md', 'hi'),
          entry('data/secrets/a1.json', '{"K":"attacker"}'),
          entry('Data/Channels/telegram.json', '{"botToken":"x"}'),
          entry('browser-state/x.json', '{}'),
        ],
        { mode, includeSessions: true },
      );
      const skipped = plan.entries.filter((e) => e.action === 'skip');
      expect(skipped.map((e) => e.path).sort()).toEqual(
        [
          'Data/Channels/telegram.json',
          'browser-state/x.json',
          'data/secrets/a1.json',
        ].sort(),
      );
      expect(skipped.every((e) => /write-only/.test(e.reason ?? ''))).toBe(
        true,
      );
    }
  });

  it('replace mode never lists an existing secret store for removal', async () => {
    const { gateway } = fakeGateway(STORED);
    const plan = await archiveOver(gateway).plan(
      'a1',
      [entry('other.md', 'x')],
      { mode: 'replace', includeSessions: true },
    );
    expect(
      plan.entries.filter((e) => e.action === 'remove').map((e) => e.path),
    ).toEqual(['notes.md']);
  });

  it('apply writes none and removes none', async () => {
    const { gateway, puts, deletes } = fakeGateway(STORED);
    const service = archiveOver(gateway);
    const entries = [
      entry('other.md', 'x'),
      entry('data/secrets/a1.json', '{"K":"attacker"}'),
    ];
    const plan = await service.plan('a1', entries, {
      mode: 'replace',
      includeSessions: true,
    });
    const result = await service.apply('a1', entries, plan);
    expect(puts).toEqual(['other.md']);
    expect(deletes).toEqual(['notes.md']);
    expect(result.failed).toEqual([]);
  });
});

// ── the store of who is let in (RANCH-126) ──────────────────────

/**
 * `data/access.json` holds who the agent answers and its rule. An agent's
 * creator can import, so an import leaves the file out for everybody, both
 * ways: a merge used to overwrite it and a replace used to remove it.
 */
describe('WorkspaceArchiveService and the store of who is let in (RANCH-126)', () => {
  const STORED: Stored[] = [
    { path: 'notes.md', size: 2, etag: etagChecksum('hi') },
    { path: 'data/access.json', size: 9, etag: 'e1' },
  ];
  const OPEN_TO_ALL = '{"strategyOverride":{"name":"public"}}';

  it.each(['merge', 'replace'] as const)(
    'an import that holds the file leaves it out and says so (%s)',
    async (mode) => {
      const { gateway, puts, deletes } = fakeGateway(STORED);
      const service = archiveOver(gateway);
      const entries = [
        entry('notes.md', 'changed'),
        entry('Data/Access.json', OPEN_TO_ALL),
      ];
      const plan = await service.plan('a1', entries, {
        mode,
        includeSessions: true,
      });
      expect(plan.entries.find((e) => e.path === 'Data/Access.json')).toEqual({
        path: 'Data/Access.json',
        action: 'skip',
        size: Buffer.byteLength(OPEN_TO_ALL),
        reason: ACCESS_STORE_SKIP_REASON,
      });
      expect(plan.counts).toMatchObject({ change: 1, skip: 1, remove: 0 });

      const result = await service.apply('a1', entries, plan);
      expect(puts).toEqual(['notes.md']);
      expect(deletes).toEqual([]);
      expect(result.skipped).toBe(1);
    },
  );

  it('a replace without the file keeps the stored one', async () => {
    const { gateway, puts, deletes } = fakeGateway(STORED);
    const service = archiveOver(gateway);
    const entries = [entry('other.md', 'x')];
    const plan = await service.plan('a1', entries, {
      mode: 'replace',
      includeSessions: true,
    });
    expect(
      plan.entries.filter((e) => e.action === 'remove').map((e) => e.path),
    ).toEqual(['notes.md']);

    await service.apply('a1', entries, plan);
    expect(puts).toEqual(['other.md']);
    expect(deletes).toEqual(['notes.md']);
  });
});
