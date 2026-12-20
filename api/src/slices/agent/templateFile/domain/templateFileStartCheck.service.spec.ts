import { Logger } from '@nestjs/common';
import {
  START_REPORT_KINDS,
  StartReportService,
} from '#/setup/startChecks/startReport.service';
import type { ITemplateGateway } from '#/agent/template/domain';
import type { ITemplateFileGateway } from './templateFile.gateway';
import {
  SECRET_STORE_FILES_NAMED,
  TemplateFileStartCheck,
} from './templateFileStartCheck.service';

/**
 * A template stored before RANCH-79 may hold files on the paths that are an
 * agent's secret stores. They are no longer copied into an agent and no
 * longer accepted; the ones already there are named to the Owner at start,
 * by template and path, and left where they are.
 */
function build(
  files: Record<string, string[] | Error>,
  templates: { id: string; name: string }[] = Object.keys(files).map((id) => ({
    id,
    name: `Name of ${id}`,
  })),
) {
  const fileGateway = {
    list: jest.fn((id: string) => {
      const found = files[id];
      if (found instanceof Error) return Promise.reject(found);
      return Promise.resolve(
        (found ?? []).map((path) => ({
          path,
          size: 1,
          updatedAt: new Date(0),
        })),
      );
    }),
    wipe: jest.fn(),
    save: jest.fn(),
    uploadMany: jest.fn(),
  };
  const report = new StartReportService();
  const check = new TemplateFileStartCheck(
    {
      findAll: () => Promise.resolve(templates),
    } as unknown as ITemplateGateway,
    fileGateway as unknown as ITemplateFileGateway,
    report,
  );
  return { check, fileGateway, report };
}

describe('TemplateFileStartCheck: template files on secret-store paths', () => {
  let warn: jest.SpyInstance;

  beforeEach(() => {
    warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => {});
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => {});
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('names each such file by template and path, and no other file', async () => {
    const { check, report } = build({
      'docs-helper': [
        'SOUL.md',
        'data/seed.json',
        'data/secrets/agent.json',
        'Browser-State/u1/state.json',
      ],
      bakery: ['SOUL.md', 'skills/faq/SKILL.md'],
      support: ['data/channels.json'],
    });

    await check.run();

    expect(report.read().lines).toEqual([
      {
        kind: 'template_file_on_secret_store',
        name: 'Name of docs-helper (docs-helper): data/secrets/agent.json',
        text: START_REPORT_KINDS.template_file_on_secret_store,
      },
      {
        kind: 'template_file_on_secret_store',
        name: 'Name of docs-helper (docs-helper): Browser-State/u1/state.json',
        text: START_REPORT_KINDS.template_file_on_secret_store,
      },
      {
        kind: 'template_file_on_secret_store',
        name: 'Name of support (support): data/channels.json',
        text: START_REPORT_KINDS.template_file_on_secret_store,
      },
    ]);
  });

  it('reads paths only and changes nothing in storage', async () => {
    const { check, fileGateway } = build({
      'docs-helper': ['data/secrets/agent.json'],
    });

    await check.run();

    expect(fileGateway.wipe).not.toHaveBeenCalled();
    expect(fileGateway.save).not.toHaveBeenCalled();
    expect(fileGateway.uploadMany).not.toHaveBeenCalled();
  });

  it('names a few and counts the rest when a template holds many', async () => {
    const many = Array.from(
      { length: SECRET_STORE_FILES_NAMED + 7 },
      (_, i) => `data/secrets/users/u${String(i).padStart(3, '0')}.json`,
    );
    const { check, report } = build({ 'docs-helper': many });

    await check.run();

    const names = report.read().lines.map((line) => line.name);
    expect(names).toHaveLength(SECRET_STORE_FILES_NAMED + 1);
    expect(names[names.length - 1]).toBe(
      'Name of docs-helper (docs-helper): and 7 more files',
    );
  });

  it('leaves out a template whose id is not one path segment: no key is built from it', async () => {
    const { check, fileGateway, report } = build(
      { 'docs-helper': ['data/secrets/agent.json'] },
      [
        { id: 'docs-helper/skills', name: 'Nested' },
        { id: 'docs-helper', name: 'Docs Helper' },
      ],
    );

    await check.run();

    expect(fileGateway.list.mock.calls.map((call) => call[0])).toEqual([
      'docs-helper',
    ]);
    expect(report.read().lines).toHaveLength(1);
  });

  it('never stops or fails a start: storage that cannot be listed is one warning', async () => {
    const { check, fileGateway, report } = build({
      'docs-helper': new Error('S3 bucket is not configured'),
      bakery: ['data/secrets/agent.json'],
    });

    expect(() => check.onApplicationBootstrap()).not.toThrow();
    await expect(check.run()).resolves.toBeUndefined();

    // The first failure ends the pass: the storage is not there to ask.
    expect(fileGateway.list.mock.calls.map((call) => call[0])).toContain(
      'docs-helper',
    );
    expect(report.read().lines).toEqual([]);
    expect(
      warn.mock.calls.filter((call) =>
        String(call[0]).includes('could not be listed'),
      ),
    ).toHaveLength(1);
  });
});
