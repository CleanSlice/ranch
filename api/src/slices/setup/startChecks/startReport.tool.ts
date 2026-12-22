import { Injectable } from '@nestjs/common';
import type { Request } from 'express';
import { z } from 'zod';
import { Tool, ToolAudience, ToolTopics } from '#mcp';
import type { IConditionallyListedTool } from '#/mcp/interfaces/conditional-listing.interface';
import {
  callerIsOwner,
  ok,
  requireOwner,
  type ToolResult,
} from '#/mcp/tooling';
import { StartReportService } from './startReport.service';

/**
 * The start report, from the chat (RANCH-79). Mirrors `GET /start-report`,
 * which is `@Roles(Owner)`, and reads the same collector.
 */
@ToolAudience('owner')
@Injectable()
export class StartReportTool implements IConditionallyListedTool {
  constructor(private readonly report: StartReportService) {}

  async isListedForRequest(httpRequest: Request): Promise<boolean> {
    return Promise.resolve(callerIsOwner(httpRequest));
  }

  @Tool({
    name: 'get_start_report',
    topic: ToolTopics.Platform,
    effect: 'read',
    title: 'Start report of the API',
    template: 'What did the API report when it last started?',
    description:
      'What the running Ranch API found when it started that the Owner ' +
      'should know and that did not stop it: for example a signing secret ' +
      'that is too short. Returns `startedAt` and `lines`; each line has a ' +
      '`kind` (which rule), a `name` (which setting or row it is about) and ' +
      '`text` (the sentence to relay). A line never holds a value, so there ' +
      'is none to show: what a line names is changed where the installation ' +
      'is configured, not through a tool. An empty list means the start had ' +
      'nothing to report. The report is of this start: it is made again at ' +
      'every restart of the API.',
    parameters: z.object({}),
  })
  async getStartReport(
    _args: Record<string, never>,
    _context: unknown,
    httpRequest: Request,
  ): Promise<ToolResult> {
    requireOwner(httpRequest);
    const report = this.report.read();
    const count = report.lines.length;
    return Promise.resolve(
      ok({
        ...report,
        message:
          count === 0
            ? 'The API had nothing to report at its start.'
            : `The API reported ${count} line${count === 1 ? '' : 's'} at its start.`,
      }),
    );
  }
}
