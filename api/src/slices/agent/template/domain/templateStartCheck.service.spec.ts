import { Logger } from '@nestjs/common';
import {
  START_REPORT_KINDS,
  StartReportService,
} from '#/setup/startChecks/startReport.service';
import type { ITemplateGateway } from './template.gateway';
import type { ITemplateData } from './template.types';
import { TemplateStartCheck } from './templateStartCheck.service';

/**
 * What a start says about the templates it finds (RANCH-79). A row that
 * fails a rule made after it was stored is named to the Owner and left as
 * it is: the start goes on, and nothing is renamed behind anybody's back.
 */
const template = (id: string, name: string): ITemplateData =>
  ({ id, name }) as unknown as ITemplateData;

function build(
  rows: ITemplateData[] | Error,
  rewritten: { id: string; name: string }[] | Error = [],
) {
  const templates = {
    findAll: jest.fn(() =>
      rows instanceof Error ? Promise.reject(rows) : Promise.resolve(rows),
    ),
    rewriteStoredAsRead: jest.fn(() =>
      rewritten instanceof Error
        ? Promise.reject(rewritten)
        : Promise.resolve(rewritten),
    ),
    update: jest.fn(),
    delete: jest.fn(),
    createWithId: jest.fn(),
  };
  const report = new StartReportService();
  const check = new TemplateStartCheck(
    templates as unknown as ITemplateGateway,
    report,
  );
  return { check, templates, report };
}

describe('TemplateStartCheck: templates whose id is not one path segment', () => {
  beforeEach(() => {
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => {});
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => {});
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('names each one in the start report, by name and id', async () => {
    const { check, report } = build([
      template('docs-helper', 'Docs Helper'),
      template('support/skills', 'Nested'),
      template('template-0b9f6a3e-6c1d-4f0e-9d7a-2f1c3b4a5d6e', 'Made here'),
      // Refused for a new id, and one segment all the same: it keeps its
      // own files and is not named.
      template('.hidden', 'Hidden'),
      template('support\\notes', 'Backslash'),
    ]);
    await check.onApplicationBootstrap();

    expect(report.read().lines).toEqual([
      {
        kind: 'template_id_not_one_segment',
        name: 'Nested (support/skills)',
        text: START_REPORT_KINDS.template_id_not_one_segment,
      },
      {
        kind: 'template_id_not_one_segment',
        name: 'Backslash (support\\notes)',
        text: START_REPORT_KINDS.template_id_not_one_segment,
      },
    ]);
  });

  it('rewrites no row: the id stays as it was stored', async () => {
    const { check, templates } = build([template('support/skills', 'Nested')]);
    await check.onApplicationBootstrap();

    expect(templates.update).not.toHaveBeenCalled();
    expect(templates.delete).not.toHaveBeenCalled();
    expect(templates.createWithId).not.toHaveBeenCalled();
  });

  it('says nothing when every id is one segment', async () => {
    const { check, report } = build([template('docs-helper', 'Docs Helper')]);
    await check.onApplicationBootstrap();

    expect(report.read().lines).toEqual([]);
  });

  it('never stops a start: a table that cannot be read is a warning', async () => {
    const { check, report } = build(new Error('connection refused'));

    await expect(check.onApplicationBootstrap()).resolves.toBeUndefined();
    expect(report.read().lines).toEqual([]);
  });
});

describe('TemplateStartCheck: rows that held a credential their manifest spelled out', () => {
  beforeEach(() => {
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => {});
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => {});
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('has them rewritten at start and names each one, by name and id', async () => {
    const { check, templates, report } = build(
      [],
      [
        { id: 'docs-helper', name: 'Docs Helper' },
        { id: 'bakery', name: 'Bakery' },
      ],
    );
    await check.onApplicationBootstrap();

    expect(templates.rewriteStoredAsRead).toHaveBeenCalledTimes(1);
    expect(report.read().lines).toEqual([
      {
        kind: 'template_stored_credential_removed',
        name: 'Docs Helper (docs-helper)',
        text: START_REPORT_KINDS.template_stored_credential_removed,
      },
      {
        kind: 'template_stored_credential_removed',
        name: 'Bakery (bakery)',
        text: START_REPORT_KINDS.template_stored_credential_removed,
      },
    ]);
  });

  it('says nothing when no row held one', async () => {
    const { check, report } = build([], []);
    await check.onApplicationBootstrap();

    expect(report.read().lines).toEqual([]);
  });

  it('never stops a start, and still names the ids that are not one segment', async () => {
    const { check, report } = build(
      [template('support/skills', 'Nested')],
      new Error('connection refused'),
    );

    await expect(check.onApplicationBootstrap()).resolves.toBeUndefined();
    expect(report.read().lines.map((line) => line.kind)).toEqual([
      'template_id_not_one_segment',
    ]);
  });
});
