import 'reflect-metadata';
import { ForbiddenException, Logger } from '@nestjs/common';
import type { Request } from 'express';
import { MCP_TOOL_METADATA_KEY, toolAudienceOf } from '#/mcp/decorators';
import { asGuest, asPerson, asTrustedAgent } from '#/mcp/testing';
import { UserRoleTypes } from '#/user/user/domain';
import { START_REPORT_KINDS, StartReportService } from './startReport.service';
import { StartReportTool } from './startReport.tool';

const request = (roles: UserRoleTypes[]): Request =>
  ({ user: { sub: 'agent:ranch', email: '', roles } }) as unknown as Request;

// The Ranch assistant on its own schedule, and the same agent answering a
// person: its token carries Owner either way, the party decides.
const assistant = () => asTrustedAgent(request([UserRoleTypes.Owner]));
const answering = (role: UserRoleTypes) =>
  asPerson(request([UserRoleTypes.Owner]), role);
const plainAgent = () => asTrustedAgent(request([UserRoleTypes.Agent]));
const guest = () => asGuest(request([UserRoleTypes.Owner]));

const harness = () => {
  const report = new StartReportService();
  const read = jest.spyOn(report, 'read');
  return { tool: new StartReportTool(report), report, read };
};

const jsonOf = (result: { content: { text: string }[] }) =>
  JSON.parse(result.content[0].text) as {
    startedAt: string;
    lines: { kind: string; name: string; text: string }[];
    message: string;
  };

describe('StartReportTool (RANCH-79)', () => {
  beforeEach(() => {
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => {});
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('is an owner tool that reads: the audience of GET /start-report', () => {
    const method = Object.getOwnPropertyDescriptor(
      StartReportTool.prototype,
      'getStartReport',
    )?.value as (...args: unknown[]) => unknown;
    expect(toolAudienceOf(StartReportTool, method)).toBe('owner');
    expect(Reflect.getMetadata(MCP_TOOL_METADATA_KEY, method)).toMatchObject({
      name: 'get_start_report',
      effect: 'read',
    });
  });

  it('is listed for the Owner and for the assistant acting for itself, and for nobody else', async () => {
    const { tool } = harness();
    await expect(tool.isListedForRequest(assistant())).resolves.toBe(true);
    await expect(
      tool.isListedForRequest(answering(UserRoleTypes.Owner)),
    ).resolves.toBe(true);
    await expect(
      tool.isListedForRequest(answering(UserRoleTypes.Admin)),
    ).resolves.toBe(false);
    await expect(
      tool.isListedForRequest(answering(UserRoleTypes.User)),
    ).resolves.toBe(false);
    await expect(tool.isListedForRequest(plainAgent())).resolves.toBe(false);
    await expect(tool.isListedForRequest(guest())).resolves.toBe(false);
  });

  it.each([
    ['an Admin, through the assistant', () => answering(UserRoleTypes.Admin)],
    ['a User, through the assistant', () => answering(UserRoleTypes.User)],
    ['a plain agent', plainAgent],
    ['a guest', guest],
  ])('refuses %s before reading anything', async (_who, caller) => {
    const { tool, read } = harness();
    await expect(tool.getStartReport({}, null, caller())).rejects.toThrow(
      ForbiddenException,
    );
    expect(read).not.toHaveBeenCalled();
  });

  it('answers the Owner with the lines, by kind and name', async () => {
    const { tool, report } = harness();
    report.add('short_signing_secret', 'JWT_SECRET');

    const answer = jsonOf(
      await tool.getStartReport({}, null, answering(UserRoleTypes.Owner)),
    );
    expect(answer.startedAt).toBe(report.read().startedAt);
    expect(answer.lines).toEqual([
      {
        kind: 'short_signing_secret',
        name: 'JWT_SECRET',
        text: START_REPORT_KINDS.short_signing_secret,
      },
    ]);
    expect(answer.message).toContain('1 line');
  });

  it('says so when the start had nothing to report', async () => {
    const { tool } = harness();
    const answer = jsonOf(await tool.getStartReport({}, null, assistant()));
    expect(answer.lines).toEqual([]);
    expect(answer.message).toContain('nothing to report');
  });
});
