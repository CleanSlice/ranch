import { Injectable } from '@nestjs/common';
import { Request } from 'express';
import { z } from 'zod';
import { Tool, ToolAudience, ToolTopics } from '#mcp';
import {
  callerIsOperator,
  ok,
  requireOperator,
  type ToolResult,
} from '#/mcp/tooling';
import type { IConditionallyListedTool } from '#/mcp/interfaces/conditional-listing.interface';
import { GithubTokenCheckService } from './domain';

/**
 * The "Check token" button of Settings → GitHub, from the chat (CLEAN-275).
 * The same service the route calls: GitHub is asked with the stored token
 * and the answer names the account and its scopes, never the token.
 * Operator-only, as the other settings tools.
 */
@ToolAudience('admin')
@Injectable()
export class GithubTokenTool implements IConditionallyListedTool {
  constructor(private readonly checks: GithubTokenCheckService) {}

  async isListedForRequest(httpRequest: Request): Promise<boolean> {
    return Promise.resolve(callerIsOperator(httpRequest));
  }

  @Tool({
    name: 'check_github_token',
    topic: ToolTopics.Settings,
    effect: 'read',
    title: 'Check the GitHub token',
    template: 'Does the GitHub token in Settings still work?',
    description:
      'Ask GitHub whether the stored integrations.github_pat works: the ' +
      'account it belongs to, its scopes (classic tokens; read:packages is ' +
      'needed to pull private images), the rate limit, and whether ' +
      'integrations.github_username names the same account. The token is ' +
      'never returned. To replace it, upsert_setting integrations.github_pat.',
    parameters: z.object({}),
  })
  async checkGithubToken(
    _args: Record<string, never>,
    _context: unknown,
    httpRequest: Request,
  ): Promise<ToolResult> {
    requireOperator(httpRequest);
    return ok(await this.checks.check());
  }
}
