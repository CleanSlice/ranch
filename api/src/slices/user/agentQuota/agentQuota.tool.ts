import { Injectable } from '@nestjs/common';
import type { Request } from 'express';
import { z } from 'zod';
import { Tool, ToolAudience, ToolTopics } from '#mcp';
import {
  callerIsOperator,
  callerParty,
  err,
  ok,
  requireOperator,
  type ToolResult,
} from '#/mcp/tooling';
import type { IConditionallyListedTool } from '#/mcp/interfaces/conditional-listing.interface';
import type { IAccessEditor } from '#/user/agentAccess/domain/agentAccess.types';
import { UserRoleTypes } from '#/user/user/domain/user.types';
import { AgentQuotaError, AgentQuotaService, MAX_AGENT_QUOTA } from './domain';

function editorOf(httpRequest: Request): IAccessEditor {
  const party = callerParty(httpRequest);
  return party.kind === 'person' ? party : { kind: 'trusted' };
}

/**
 * How many agents a User may own (RANCH-62): the profile's Agents card and
 * the Owner's role card, for the assistant.
 */
@ToolAudience('admin')
@Injectable()
export class AgentQuotaTool implements IConditionallyListedTool {
  constructor(private readonly quotas: AgentQuotaService) {}

  async isListedForRequest(httpRequest: Request): Promise<boolean> {
    return Promise.resolve(callerIsOperator(httpRequest));
  }

  @Tool({
    name: 'get_user_agent_quota',
    topic: ToolTopics.UsersKeys,
    effect: 'read',
    title: "Show a user's agent quota",
    template: 'How many agents may «email» create?',
    description:
      'How many agents one user account may own, whether that number is the ' +
      'User role’s or set for them, how many they own and how many over the ' +
      'quota they are. Only accounts with the User role have a quota.',
    parameters: z.object({ userId: z.string() }),
  })
  async getUserAgentQuota(
    { userId }: { userId: string },
    _context: unknown,
    httpRequest: Request,
  ): Promise<ToolResult> {
    requireOperator(httpRequest);
    try {
      return ok(await this.quotas.view(editorOf(httpRequest), userId));
    } catch (e) {
      return refusal(e);
    }
  }

  @Tool({
    name: 'set_user_agent_quota',
    topic: ToolTopics.UsersKeys,
    effect: 'write',
    title: "Set or reset a user's agent quota",
    template: 'Let «email» create «n» agents',
    description:
      `Give one user account its own agent quota (a whole number from 0 to ${MAX_AGENT_QUOTA}), ` +
      'or reset: true to return it to the User role’s number. A quota below ' +
      'what the user owns is saved, stops nothing, and the answer says by how ' +
      'much they are over: tell the person.',
    parameters: z.object({
      userId: z.string(),
      quota: z.number().int().optional(),
      reset: z.boolean().optional(),
    }),
  })
  async setUserAgentQuota(
    args: { userId: string; quota?: number; reset?: boolean },
    _context: unknown,
    httpRequest: Request,
  ): Promise<ToolResult> {
    requireOperator(httpRequest);
    if ((args.quota === undefined) === (args.reset !== true)) {
      return err('Pass exactly one of quota or reset: true.');
    }
    try {
      const editor = editorOf(httpRequest);
      return ok(
        args.reset
          ? await this.quotas.resetForUser(editor, args.userId)
          : await this.quotas.setForUser(editor, args.userId, args.quota),
      );
    } catch (e) {
      return refusal(e);
    }
  }

  @Tool({
    name: 'get_role_offer',
    topic: ToolTopics.UsersKeys,
    effect: 'read',
    title: 'Show what the User role gets',
    template: 'What does every user get?',
    description:
      'What the User role gets: `quota`, how many agents an account ' +
      'without its own number may own; `templatesForUsers`, how many ' +
      'templates are offered to users; and `differing`, every user whose ' +
      'quota or templates differ from the role (their own quota, or null, ' +
      'and how many templates were added and removed for them). The Owner ' +
      'only. set_role_agent_quota changes the number.',
    parameters: z.object({}),
  })
  async getRoleOffer(
    _args: Record<string, never>,
    _context: unknown,
    httpRequest: Request,
  ): Promise<ToolResult> {
    requireOperator(httpRequest);
    const party = callerParty(httpRequest);
    if (party.kind === 'person' && party.role !== UserRoleTypes.Owner) {
      return err('Only the Owner reads what the User role gets.');
    }
    return ok(await this.quotas.roleOffer());
  }

  @Tool({
    name: 'set_role_agent_quota',
    topic: ToolTopics.UsersKeys,
    effect: 'write',
    title: 'Set how many agents every user may create',
    template: 'Let every user create «n» agents',
    description:
      'How many agents every user account without its own number may own. ' +
      'The Owner only. 0 means users cannot create agents.',
    parameters: z.object({ quota: z.number().int() }),
  })
  async setRoleAgentQuota(
    { quota }: { quota: number },
    _context: unknown,
    httpRequest: Request,
  ): Promise<ToolResult> {
    requireOperator(httpRequest);
    const party = callerParty(httpRequest);
    if (party.kind === 'person' && party.role !== UserRoleTypes.Owner) {
      return err('Only the Owner sets how many agents every user may create.');
    }
    try {
      const offer = await this.quotas.setRoleQuota(
        editorOf(httpRequest),
        quota,
      );
      const own = offer.differing.filter((d) => d.quota !== null).length;
      const keep = own ? `; ${own} user(s) keep their own number` : '';
      return ok({
        ...offer,
        message: `Users without their own number may now own ${offer.quota} agent(s)${keep}.`,
      });
    } catch (e) {
      return refusal(e);
    }
  }
}

function refusal(e: unknown): ToolResult {
  if (!(e instanceof AgentQuotaError)) throw e;
  return err(e.message);
}
