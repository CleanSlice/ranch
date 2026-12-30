import { Injectable, Logger } from '@nestjs/common';
import { Request } from 'express';
import { z } from 'zod';
import { Tool, ToolAudience, ToolTopics } from '#mcp';
import {
  callerKeptToAgent,
  err,
  ok,
  requirePerson,
  type ToolResult,
} from '#/mcp/tooling';
import type { IConditionallyListedTool } from '#/mcp/interfaces/conditional-listing.interface';
import { UserAgentService } from './domain/userAgent.service';
import { UserAgentError, UserAgentErrorCodes } from './domain/userAgent.types';

const THROUGH_AN_AGENT =
  'An agent of one’s own is created through the Ranch assistant or in the ' +
  'console, not through another agent. Nothing was done.';

/**
 * A person's own agents from the chat (RANCH-132): what they may create and
 * creating one, by the routes of `MeAgentController` (RANCH-64). The
 * operator's `create_agent` takes every setting and is not counted against
 * anybody; this one takes a template and a name, like the form in the
 * console, and is held to the person's quota and to the templates offered
 * to them by the same service.
 *
 * Whose agent is never an argument: it is the person the call is made for.
 *
 * Only through the Ranch assistant or the person's own client. An ordinary
 * agent that answers an Owner or Admin would otherwise create agents with
 * their role, which no quota counts and which sees every template; and for
 * anybody it would spend their quota on what a page it read told it to do.
 * So it is not offered these tools and is refused if it calls them.
 */
@ToolAudience('person')
@Injectable()
export class MyAgentTool implements IConditionallyListedTool {
  private readonly logger = new Logger(MyAgentTool.name);

  constructor(private readonly userAgents: UserAgentService) {}

  async isListedForRequest(httpRequest: Request): Promise<boolean> {
    return Promise.resolve(callerKeptToAgent(httpRequest) === null);
  }

  @Tool({
    name: 'get_my_agent_offer',
    topic: ToolTopics.Agents,
    effect: 'read',
    title: 'What you can create',
    template: 'Can I create an agent of my own, and from what?',
    description:
      'Whether the person asking can create an agent of their own now, and ' +
      'from which templates, as the create form of their console shows it. ' +
      '`canCreate` false comes with `reason`: quota_zero (they are given ' +
      'no agents of their own), quota_reached (they have as many as they ' +
      'are given) or no_templates (none is offered to them). `quota` says ' +
      'how many they are given and how many they have; it is null for an ' +
      'Owner or Admin, whose agents are not counted. `hasRoom` false means ' +
      'the cluster has no room for one more agent now, whatever ' +
      '`canCreate` says. Each template is a ' +
      'card: its `id` and name, what it is for, what it needs, example ' +
      'questions, its size, and how many skills, tool servers and ' +
      'knowledge bases it brings (counts only). Call it before ' +
      'create_my_agent, which takes a template `id` from here.',
    parameters: z.object({}),
  })
  async getMyAgentOffer(
    _args: Record<string, never>,
    _context: unknown,
    httpRequest: Request,
  ): Promise<ToolResult> {
    const person = requirePerson(httpRequest);
    if (callerKeptToAgent(httpRequest) !== null) return err(THROUGH_AN_AGENT);
    return ok(await this.userAgents.offer(person));
  }

  @Tool({
    name: 'create_my_agent',
    topic: ToolTopics.Agents,
    effect: 'write',
    title: 'Create an agent of your own',
    template: 'Create my own agent «name» from the template «template»',
    description:
      'Create an agent that belongs to the person asking, from a template ' +
      'offered to them (get_my_agent_offer has the ids) and a name. ' +
      'Everything else comes from the template; the agent is private and ' +
      'the person is its creator. It counts against their quota, so ask ' +
      'before creating one they did not ask for. Refused, with nothing ' +
      'created, when the template is not offered to them, the quota is ' +
      'reached, one of their agents already has this name, the name is ' +
      'empty or longer than 64 characters, or the cluster has no room. ' +
      'The agent starts by itself and takes a minute or two: get_agent ' +
      'shows its status.',
    parameters: z.object({
      templateId: z.string().describe('Template id from get_my_agent_offer'),
      name: z.string().describe('Name of the new agent, up to 64 characters'),
    }),
  })
  async createMyAgent(
    args: { templateId: string; name: string },
    _context: unknown,
    httpRequest: Request,
  ): Promise<ToolResult> {
    const person = requirePerson(httpRequest);
    if (callerKeptToAgent(httpRequest) !== null) return err(THROUGH_AN_AGENT);
    try {
      const agent = await this.userAgents.create(person, {
        templateId: args.templateId,
        name: args.name,
      });
      if (!agent) return err('The agent was not created. Nothing was done.');
      this.logger.log(`Own agent created through MCP: ${agent.id}`);
      return ok({
        agent: {
          id: agent.id,
          name: agent.name,
          templateId: agent.templateId,
          status: agent.status,
        },
        message: `Agent «${agent.name}» is created and is starting. get_agent shows when it is running.`,
      });
    } catch (e) {
      if (!(e instanceof UserAgentError)) throw e;
      // Not offered, not visible and not existing answer alike (FR-004).
      if (e.code === UserAgentErrorCodes.TemplateNotFound) {
        return err(
          `Template ${args.templateId} not found — call get_my_agent_offer for the templates this person may use. Nothing was created.`,
        );
      }
      return err(`${e.message} (${e.code}) Nothing was created.`);
    }
  }
}
