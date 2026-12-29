import { Injectable, NotFoundException } from '@nestjs/common';
import { Request } from 'express';
import { z } from 'zod';
import { Tool, ToolAudience, ToolTopics } from '#mcp';
import {
  agentNotFound,
  callerIsOperator,
  callerParty,
  ok,
  requireOperator,
  type ToolResult,
} from '#/mcp/tooling';
import type { IConditionallyListedTool } from '#/mcp/interfaces/conditional-listing.interface';
import { AgentAccessService } from '#/user/agentAccess/domain/agentAccess.service';
import { ToolCatalogService } from './domain/toolCatalog.service';

/**
 * The Tools panel of an agent's chat, from the chat (RANCH-132): which of
 * Ranch's tools this agent is given and whether its running pod has them,
 * by the route `GET /agents/:id/tools`. It answers the question the panel
 * answers: "why does this agent say it has no such tool" (its template
 * limits the tools, or the pod started before the tool existed).
 *
 * Names and titles only. The descriptions are what the agent itself is
 * given and run to tens of thousands of words for a whole catalogue.
 */
@ToolAudience('admin')
@Injectable()
export class ToolCatalogTool implements IConditionallyListedTool {
  constructor(
    private readonly catalog: ToolCatalogService,
    private readonly access: AgentAccessService,
  ) {}

  async isListedForRequest(httpRequest: Request): Promise<boolean> {
    return Promise.resolve(callerIsOperator(httpRequest));
  }

  @Tool({
    name: 'list_agent_tools',
    topic: ToolTopics.Agents,
    effect: 'read',
    title: 'List the tools an agent is given',
    template: 'Which tools does the agent «name» have?',
    description:
      'The tools one agent is given from Ranch’s own tool server, grouped ' +
      'by topic as the Tools panel of its chat shows them, and its other ' +
      'tool servers as groups without tools (their tools are served by ' +
      'the server itself). This is what the agent holds when it acts for ' +
      'itself. When it answers a signed-in person it is also offered that ' +
      'person’s own tools (get_my_stats, list_my_chats and the like), ' +
      'which are not listed here: so a tool missing from this list is not ' +
      'proof that the agent cannot call it for a person. A template that ' +
      'limits the tools leaves every other tool out in both cases, and an ' +
      'empty list usually means that. Each tool has `inPod`: true when the running pod ' +
      'listed it, false when it did not (the agent gets it after a ' +
      'restart, and the group says `afterRestart`), null when no pod ' +
      'runs. `listingState` says whether those flags mean anything: ' +
      '`fresh` yes, `pending` the pod has not listed its tools yet, ' +
      '`none` no pod runs. Names and titles only. Takes the agent id — ' +
      'resolve a name with list_agents first.',
    parameters: z.object({
      id: z.string().describe('Agent id — pick from list_agents'),
    }),
  })
  async listAgentTools(
    { id }: { id: string },
    _context: unknown,
    httpRequest: Request,
  ): Promise<ToolResult> {
    requireOperator(httpRequest);
    // An agent this caller does not reach is an agent that does not exist.
    if (!(await this.access.reaches(callerParty(httpRequest), id))) {
      return agentNotFound(httpRequest, id);
    }
    try {
      const found = await this.catalog.forAgent(id);
      return ok({
        agentId: found.agentId,
        podStartedAt: found.podStartedAt,
        listedAt: found.listedAt,
        listingState: found.listingState,
        total: found.groups.reduce((sum, g) => sum + g.tools.length, 0),
        groups: found.groups.map((group) => ({
          key: group.key,
          title: group.title,
          kind: group.kind,
          afterRestart: group.afterRestart,
          tools: group.tools.map((tool) => ({
            name: tool.name,
            title: tool.title,
            destructive: tool.destructive,
            inPod: tool.inPod,
          })),
        })),
      });
    } catch (e) {
      if (e instanceof NotFoundException) return agentNotFound(httpRequest, id);
      throw e;
    }
  }
}
