import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { ROLES_METADATA_KEY } from '#/user/auth/guards/roles.decorator';
import { UserRoleTypes } from '#/user/user/domain';
import { StartReportController } from './startReport.controller';
import {
  START_REPORT_KINDS,
  START_REPORT_NAME_MAX,
  StartReportService,
} from './startReport.service';

describe('StartReportService', () => {
  let warn: jest.SpyInstance;
  let log: jest.SpyInstance;

  beforeEach(() => {
    warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => {});
    log = jest.spyOn(Logger.prototype, 'log').mockImplementation(() => {});
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('keeps what a contributor adds, by kind and name, with the sentence of the kind', () => {
    const report = new StartReportService();
    report.add('short_signing_secret', 'JWT_SECRET');

    expect(report.read().lines).toEqual([
      {
        kind: 'short_signing_secret',
        name: 'JWT_SECRET',
        text: START_REPORT_KINDS.short_signing_secret,
      },
    ]);
  });

  it('a line is a kind, a name and the kind’s sentence: there is nowhere to put a value', () => {
    const report = new StartReportService();
    // A contributor that passes more is not kept: `add` takes two strings.
    (report.add as (...args: unknown[]) => void)(
      'short_signing_secret',
      'JWT_SECRET',
      'the-value-itself',
    );

    const [line] = report.read().lines;
    expect(Object.keys(line).sort()).toEqual(['kind', 'name', 'text']);
    expect(JSON.stringify(report.read())).not.toContain('the-value-itself');
    expect(Object.keys(report.read()).sort()).toEqual(['lines', 'startedAt']);
  });

  it('keeps a name to one short line, so a pasted value cannot fill the report', () => {
    const report = new StartReportService();
    report.add('short_signing_secret', `  JWT_SECRET\n${'x'.repeat(500)}  `);

    const [line] = report.read().lines;
    expect(line.name).not.toContain('\n');
    expect(line.name.startsWith('JWT_SECRET ')).toBe(true);
    expect(line.name.length).toBe(START_REPORT_NAME_MAX);
  });

  it('takes the same kind and name once', () => {
    const report = new StartReportService();
    report.add('short_signing_secret', 'JWT_SECRET');
    report.add('short_signing_secret', 'JWT_SECRET');

    expect(report.read().lines).toHaveLength(1);
  });

  it('leaves out a kind it does not know and a name that is empty, and does not throw', () => {
    const report = new StartReportService();
    expect(() => {
      report.add('no_such_kind' as never, 'JWT_SECRET');
      report.add('short_signing_secret', '   ');
    }).not.toThrow();

    expect(report.read().lines).toEqual([]);
  });

  it('hands out copies: a reader cannot change the report', () => {
    const report = new StartReportService();
    report.add('short_signing_secret', 'JWT_SECRET');
    report.read().lines.pop();

    expect(report.read().lines).toHaveLength(1);
  });

  it('is logged once at start, each line by its sentence and name', () => {
    const report = new StartReportService();
    report.add('short_signing_secret', 'JWT_SECRET');

    report.logAtStart();
    report.logAtStart();

    const written = warn.mock.calls.map((call) => String(call[0]));
    expect(written).toEqual([
      'Start report: 1 line.',
      `- ${START_REPORT_KINDS.short_signing_secret}: JWT_SECRET`,
    ]);
  });

  it('says so when there is nothing to report', () => {
    const report = new StartReportService();
    report.logAtStart();

    expect(warn).not.toHaveBeenCalled();
    expect(log.mock.calls.map((call) => String(call[0]))).toEqual([
      'Start report: nothing to report.',
    ]);
  });

  it('logs a line that arrives after the report on its own, and keeps it for the reader', () => {
    const report = new StartReportService();
    report.logAtStart();
    warn.mockClear();

    report.add('short_signing_secret', 'JWT_SECRET');

    expect(warn.mock.calls.map((call) => String(call[0]))).toEqual([
      `Start report, added after start: ${START_REPORT_KINDS.short_signing_secret}: JWT_SECRET`,
    ]);
    expect(report.read().lines).toHaveLength(1);
  });

  it('has two kinds for the stand-in of the bot token check: in force, and set but not honoured (RANCH-126)', () => {
    const report = new StartReportService();
    report.add('channel_check_stand_in_in_force', 'CHANNEL_CHECK_TELEGRAM_API');
    report.add(
      'channel_check_stand_in_not_honoured',
      'CHANNEL_CHECK_TELEGRAM_API',
    );

    const lines = report.read().lines;
    expect(lines.map((line) => [line.kind, line.name])).toEqual([
      ['channel_check_stand_in_in_force', 'CHANNEL_CHECK_TELEGRAM_API'],
      ['channel_check_stand_in_not_honoured', 'CHANNEL_CHECK_TELEGRAM_API'],
    ]);
    for (const line of lines) {
      // By name: the sentence says which variable, and holds no address.
      expect(line.text).toContain('CHANNEL_CHECK_TELEGRAM_API');
      expect(line.text).not.toMatch(/https?:\/\//);
    }
    // The two are told apart: only one of them says the check is replaced.
    expect(lines[0].text).toContain('stand-in');
    expect(lines[1].text).toContain('not honoured');
    expect(lines[1].text).toContain('Telegram itself');
  });

  it('says when this start was', () => {
    const before = Date.now();
    const report = new StartReportService();
    const startedAt = Date.parse(report.read().startedAt);

    expect(startedAt).toBeGreaterThanOrEqual(before);
    expect(startedAt).toBeLessThanOrEqual(Date.now());
  });
});

describe('GET /start-report', () => {
  it('is the Owner’s alone, stated on the route', () => {
    // The descriptor, not a property read: the method is not taken off its
    // object, only looked at.
    const handler = Object.getOwnPropertyDescriptor(
      StartReportController.prototype,
      'read',
    )?.value as object;
    expect(Reflect.getMetadata(ROLES_METADATA_KEY, handler)).toEqual([
      UserRoleTypes.Owner,
    ]);
  });

  it('answers what the collector holds', () => {
    const report = new StartReportService();
    report.add('short_signing_secret', 'JWT_SECRET');

    expect(new StartReportController(report).read()).toEqual(report.read());
  });
});
