import { Injectable } from '@nestjs/common';
import { Request } from 'express';
import { z } from 'zod';
import { Tool, ToolAudience, ToolTopics } from '#mcp';
import {
  callerKeptToAgent,
  callerParty,
  ok,
  requirePerson,
  type ToolResult,
} from '#/mcp/tooling';
import { IAgentGateway } from '#/agent/agent/domain/agent.gateway';
import { AgentAccessService } from '#/user/agentAccess/domain/agentAccess.service';
import { clientIdOfAccount } from '../domain/chatIdentity';
import { ActivityService } from './activity.service';

/**
 * What each agent is doing in the person's own conversation with it, from
 * the chat (RANCH-132): the agents part of `GET /me/activity` (CLEAN-285),
 * for the person the call is made for. No text of a message or a step.
 *
 * The open questions between agents that the route also carries are left
 * to the console's feed: who may see that two agents are talking is
 * decided there from the person's console session.
 *
 * Through an agent that is not the Ranch assistant the answer is kept to
 * that agent (`callerKeptToAgent`): which other agents a person is waiting
 * on is not for the managers of this one to read in its transcript.
 */
@ToolAudience('person')
@Injectable()
export class ActivityTool {
  constructor(
    private readonly activity: ActivityService,
    private readonly access: AgentAccessService,
    private readonly agents: IAgentGateway,
  ) {}

  @Tool({
    name: 'get_my_activity',
    topic: ToolTopics.ChatsUsage,
    effect: 'read',
    title: 'What your agents are doing',
    template: 'Is any agent still working on something for me?',
    description:
      'What each agent is doing right now in its own conversation with ' +
      'the person asking, as the marks in their agent list show it: ' +
      '`waiting`, `analysing` or `writing` while it works on their ' +
      'message, `asking` while it waits for another agent, `new_reply` ' +
      'for an answer they have not seen, `unfinished` for a turn that ' +
      'ended without an answer. `since` is when that state began. An ' +
      'agent with nothing to report is not listed: an empty list means ' +
      'nobody is working for them and nothing is unread, not a fault. ' +
      'Nothing of anybody else’s conversation is in it, and no text. ' +
      'Asked through an agent that is not the Ranch assistant, only that ' +
      'agent is reported.',
    parameters: z.object({}),
  })
  async getMyActivity(
    _args: Record<string, never>,
    _context: unknown,
    httpRequest: Request,
  ): Promise<ToolResult> {
    const person = requirePerson(httpRequest);
    const only = callerKeptToAgent(httpRequest);
    const reach = await this.access.reachableIds(callerParty(httpRequest));
    const rows = await this.activity.snapshot(
      clientIdOfAccount({ id: person.userId, role: person.role }),
      (agentId) => reach.has(agentId) && (only === null || agentId === only),
    );
    const names = new Map(
      await Promise.all(
        rows.map(
          async (row) =>
            [
              row.agentId,
              (await this.agents.findById(row.agentId))?.name ?? null,
            ] as const,
        ),
      ),
    );
    return ok({
      agents: rows.map((row) => ({
        agentId: row.agentId,
        agentName: names.get(row.agentId) ?? null,
        kind: row.kind,
        since: new Date(row.since).toISOString(),
      })),
      at: new Date().toISOString(),
    });
  }
}
