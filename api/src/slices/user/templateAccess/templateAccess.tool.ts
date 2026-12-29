import { Injectable } from '@nestjs/common';
import type { Request } from 'express';
import { z } from 'zod';
import { Tool, ToolAudience, ToolTopics } from '#mcp';
import {
  callerIsOperator,
  callerParty,
  CONFIRM_SENTENCE,
  err,
  ok,
  requireOperator,
  type ToolResult,
} from '#/mcp/tooling';
import type { IConditionallyListedTool } from '#/mcp/interfaces/conditional-listing.interface';
import type { IAccessEditor } from '#/user/agentAccess/domain/agentAccess.types';
import {
  TemplateAccessError,
  TemplateAccessErrorCodes,
  TemplateAccessService,
} from './domain';

/** The party the call is made for; a trusted caller acts as the Owner. */
function editorOf(httpRequest: Request): IAccessEditor {
  const party = callerParty(httpRequest);
  return party.kind === 'person' ? party : { kind: 'trusted' };
}

const ids = (what: string) =>
  z
    .array(z.string())
    .optional()
    .describe(`Template ids ${what} (list_templates has them)`);

/**
 * Which templates one User gets (RANCH-62): the console's Templates card on a
 * user's profile, for the assistant. Judged for the person the call is made
 * for, with the same rules as the console route.
 */
@ToolAudience('admin')
@Injectable()
export class TemplateAccessTool implements IConditionallyListedTool {
  constructor(private readonly access: TemplateAccessService) {}

  async isListedForRequest(httpRequest: Request): Promise<boolean> {
    return Promise.resolve(callerIsOperator(httpRequest));
  }

  @Tool({
    name: 'get_user_templates',
    topic: ToolTopics.UsersKeys,
    effect: 'read',
    title: 'Show which templates a user gets',
    template: 'Which templates does «email» get?',
    description:
      'Which templates one user account gets, among the templates the caller ' +
      'can see: the User role gives every template with the Users audience, ' +
      'and the account may have templates added or taken away. The Ranch ' +
      'assistant’s own template is never one of them. Each exception ' +
      'says whether it still changes anything. Takes the user id (list_users ' +
      'has them). Only accounts with the User role have exceptions.',
    parameters: z.object({ userId: z.string() }),
  })
  async getUserTemplates(
    { userId }: { userId: string },
    _context: unknown,
    httpRequest: Request,
  ): Promise<ToolResult> {
    requireOperator(httpRequest);
    try {
      return ok(await this.access.view(editorOf(httpRequest), userId));
    } catch (e) {
      return refusal(e);
    }
  }

  @Tool({
    name: 'set_user_templates',
    topic: ToolTopics.UsersKeys,
    effect: 'write',
    title: 'Change which templates a user gets',
    template: 'Give «email» the template «template»',
    destructive: true,
    description:
      'Change one user account’s template exceptions: `add` gives templates ' +
      'the role does not, `remove` takes away templates the role gives, ' +
      '`clear` drops an exception. Taking away a template the user built ' +
      'agents from changes nothing and names those agents: ask the person ' +
      'whether to keep them or deny them to the user, then call again with ' +
      'agents: "keep" or "deny". Denying also needs confirm: true. ' +
      CONFIRM_SENTENCE,
    parameters: z.object({
      userId: z.string(),
      add: ids('to give the user'),
      remove: ids('to take away from the user'),
      clear: ids('whose exception to drop'),
      agents: z.enum(['keep', 'deny']).optional(),
      confirm: z
        .boolean()
        .optional()
        .describe('Set true only after the person confirmed denying agents.'),
    }),
  })
  async setUserTemplates(
    args: {
      userId: string;
      add?: string[];
      remove?: string[];
      clear?: string[];
      agents?: 'keep' | 'deny';
      confirm?: boolean;
    },
    _context: unknown,
    httpRequest: Request,
  ): Promise<ToolResult> {
    requireOperator(httpRequest);
    if (args.agents === 'deny' && args.confirm !== true) {
      return err(
        "This will deny the user's agents built from the templates taken away; they stay, but the user no longer reaches them. Ask the person to confirm, then call again with confirm: true.",
      );
    }
    const editor = editorOf(httpRequest);
    try {
      const current = await this.access.view(editor, args.userId);
      const moved = new Set([
        ...(args.add ?? []),
        ...(args.remove ?? []),
        ...(args.clear ?? []),
      ]);
      const added = [
        ...current.added.map((t) => t.id).filter((id) => !moved.has(id)),
        ...(args.add ?? []),
      ];
      const removed = [
        ...current.removed.map((t) => t.id).filter((id) => !moved.has(id)),
        ...(args.remove ?? []),
      ];
      return ok(
        await this.access.replace(editor, args.userId, {
          added,
          removed,
          version: current.version,
          agents: args.agents,
        }),
      );
    } catch (e) {
      return refusal(e);
    }
  }
}

function refusal(e: unknown): ToolResult {
  if (!(e instanceof TemplateAccessError)) throw e;
  if (e.code === TemplateAccessErrorCodes.HasAgents) {
    return ok({
      changed: false,
      agents: e.agents,
      message:
        'The user has agents built from a template you are taking away: ' +
        (e.agents ?? []).map((a) => `«${a.name}»`).join(', ') +
        '. Ask the person whether to keep them or deny them, then call again with agents: "keep" or "deny".',
    });
  }
  return err(e.message);
}
