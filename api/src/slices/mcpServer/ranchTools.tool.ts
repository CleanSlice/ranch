import { Injectable } from '@nestjs/common';
import { Request } from 'express';
import { z } from 'zod';
import { Tool, ToolAudience, ToolTopics } from '#mcp';
import {
  callerIsOperator,
  err,
  ok,
  requireOperator,
  type ToolResult,
} from '#/mcp/tooling';
import type { IConditionallyListedTool } from '#/mcp/interfaces/conditional-listing.interface';
import { McpRegistryService } from '#/mcp/services/mcp-registry.service';

/**
 * The tools of Ranch's own tool server by name, from the chat (RANCH-135):
 * what `GET /mcp-servers/tools` gives the console for a template's tool
 * list. The static catalogue, as that route: who is offered a tool is not
 * applied here. list_agent_tools answers that for one agent.
 *
 * Names, topics and titles only. The descriptions are what an agent itself
 * is given and run to tens of thousands of words for the whole catalogue.
 */
@ToolAudience('admin')
@Injectable()
export class RanchToolsTool implements IConditionallyListedTool {
  constructor(private readonly registry: McpRegistryService) {}

  async isListedForRequest(httpRequest: Request): Promise<boolean> {
    return Promise.resolve(callerIsOperator(httpRequest));
  }

  @Tool({
    name: 'list_ranch_tools',
    topic: ToolTopics.McpServers,
    effect: 'read',
    title: 'List the tools of the Ranch server',
    template: 'Which tools does Ranch’s own tool server have?',
    description:
      'Every tool of Ranch’s own tool server: `name` (what ' +
      'set_template_tools takes), `topic` and `title`, sorted by topic and ' +
      'name. The whole catalogue, whoever asks: which of them one agent is ' +
      'given is list_agent_tools. Pass `topic` (as written in a first ' +
      'call) to read one topic. Names and titles only.',
    parameters: z.object({
      topic: z.string().optional().describe('Topic, to read one topic only'),
    }),
  })
  listRanchTools(
    { topic }: { topic?: string },
    _context: unknown,
    httpRequest: Request,
  ): ToolResult {
    requireOperator(httpRequest);
    const all = this.registry
      .getTools()
      .map((t) => ({
        name: t.metadata.name,
        topic: t.metadata.topic ?? null,
        title: t.metadata.title ?? null,
      }))
      .sort(
        (a, b) =>
          (a.topic ?? '').localeCompare(b.topic ?? '') ||
          a.name.localeCompare(b.name),
      );
    if (topic === undefined) return ok({ total: all.length, tools: all });
    const tools = all.filter((t) => t.topic === topic);
    if (tools.length === 0) {
      const topics = [...new Set(all.map((t) => t.topic ?? ''))].filter(
        Boolean,
      );
      return err(`No topic "${topic}". Topics: ${topics.join(', ')}.`);
    }
    return ok({ total: tools.length, tools });
  }
}
