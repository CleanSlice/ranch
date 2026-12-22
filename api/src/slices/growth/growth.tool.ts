import { Injectable } from '@nestjs/common';
import type { Request } from 'express';
import { z } from 'zod';
import { Tool, ToolAudience, ToolTopics } from '#mcp';
import {
  callerParty,
  err,
  ok,
  requireOperator,
  type ToolResult,
} from '#/mcp/tooling';
import { GrowthService } from './domain/growth.service';
import {
  GROWTH_CHANNELS,
  GROWTH_PERIODS,
  type GrowthPeriod,
} from './domain/growth.types';
import { isDate } from './domain/weeks';

const WEEK_LABEL = /^W\d{1,3}$/;

/**
 * The Growth page from the chat (RANCH-89; spec 051, contracts/api.md
 * "Agent tools"): the figures it shows and logging an activity. Admin, as
 * the routes are `@Roles(Owner, Admin)`, checked on the party the call is
 * made for (`requireOperator`), never on the agent's own token. Plans,
 * notes and removing an activity stay in the console (FR-025).
 *
 * `get_growth` answers nothing from settings or run errors: a token, a host
 * or a source's failure text is the console's to show, not the chat's.
 */
@ToolAudience('admin')
@Injectable()
export class GrowthTool {
  constructor(private readonly growth: GrowthService) {}

  @Tool({
    name: 'get_growth',
    topic: ToolTopics.ChatsUsage,
    effect: 'read',
    title: 'Growth figures',
    template:
      'How many new GitHub stars did we get this week, and are we on plan?',
    description:
      "The Growth page's figures: the GitHub stars goal and how far along it " +
      'is (`headline`: new stars since the start, the plan to date, `gap` ' +
      'ahead or behind, about how many a week are needed from here), ' +
      '`thisWeek` (stars against the week plan), and over `period` `github` ' +
      '(GitHub unique visitors on the days from `since` to `through`: GitHub ' +
      'keeps 14 days and publishes a day late, so name those days; and the ' +
      'share that starred) and `figures` (site ' +
      'visitors, clicks to GitHub, npm downloads, install prompts copied, ' +
      'demo questions; each with last week). `period` is `goal` (default) ' +
      'or `week`. Pass `week` as a label such as W4 or a date inside it to ' +
      "also get that week's tracker row. A null figure is not collected or " +
      'not connected: say so, never zero. `goal: null` means no goal has ' +
      'been set: say that it is set on the Growth page. Needs an administrator.',
    parameters: z.object({
      period: z
        .enum(GROWTH_PERIODS)
        .optional()
        .describe('goal (default) or week.'),
      week: z
        .string()
        .optional()
        .describe('A week label such as W4, or a date YYYY-MM-DD in it.'),
    }),
  })
  async getGrowth(
    args: { period?: unknown; week?: unknown },
    _context: unknown,
    httpRequest: Request,
  ): Promise<ToolResult> {
    requireOperator(httpRequest);
    const period = args.period ?? 'goal';
    if (!GROWTH_PERIODS.includes(period as GrowthPeriod)) {
      return err(
        '`period` is `goal` or `week`. Call get_growth again with one of them.',
      );
    }
    const week = args.week;
    if (
      week !== undefined &&
      week !== null &&
      !(typeof week === 'string' && (WEEK_LABEL.test(week) || isDate(week)))
    ) {
      return err(
        '`week` is a label such as W4 or a date YYYY-MM-DD. Call get_growth again.',
      );
    }
    const page = await this.growth.page(period as GrowthPeriod);
    const row =
      typeof week === 'string'
        ? (page.tracker.find(
            (r) => r.week === week || (r.monday <= week && week <= r.sunday),
          ) ?? null)
        : undefined;
    return ok({
      goal: page.goal,
      headline: page.headline,
      thisWeek: page.thisWeek,
      github: page.github,
      figures: page.figures,
      ...(row !== undefined ? { week: row } : {}),
    });
  }

  @Tool({
    name: 'log_growth_activity',
    topic: ToolTopics.ChatsUsage,
    effect: 'write',
    title: 'Log a growth activity',
    template: 'Log a growth activity: «what we did, where and when».',
    description:
      'Logs something done to grow, shown on the Growth chart: `channel` ' +
      `(one of ${GROWTH_CHANNELS.join(', ')}), \`note\` (up to 300 characters), ` +
      'an optional http(s) `link`, and `date` (YYYY-MM-DD; default today in ' +
      "the goal's time zone; a future date is a planned activity). Answers " +
      'the activity. Needs an administrator.',
    parameters: z.object({
      channel: z.enum(GROWTH_CHANNELS),
      note: z.string().max(300).optional(),
      link: z.string().optional(),
      date: z.string().optional().describe('YYYY-MM-DD. Default today.'),
    }),
  })
  async logActivity(
    args: { channel?: unknown; note?: unknown; link?: unknown; date?: unknown },
    _context: unknown,
    httpRequest: Request,
  ): Promise<ToolResult> {
    requireOperator(httpRequest);
    const party = callerParty(httpRequest);
    const str = (v: unknown) => (typeof v === 'string' ? v : undefined);
    try {
      const activity = await this.growth.addActivity(
        {
          date: str(args.date) ?? (await this.growth.today()),
          channel: args.channel as never,
          link: str(args.link) ?? null,
          note: str(args.note),
        },
        party.kind === 'person' ? party.userId : null,
      );
      return ok(activity);
    } catch (e) {
      // The service's 400s are written for people; pass the sentence on.
      return err(
        e instanceof Error ? e.message : 'The activity was not logged.',
      );
    }
  }
}
