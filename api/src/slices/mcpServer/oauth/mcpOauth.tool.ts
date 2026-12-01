import { HttpException, Injectable, Logger } from '@nestjs/common';
import { Request } from 'express';
import { z } from 'zod';
import { Tool, ToolAudience, ToolTopics } from '#mcp';
import {
  callerAgentId,
  callerIsOperator,
  callerIsOwner,
  callerPerson,
  err,
  ok,
  requireOperator,
  type ToolResult,
  agentNotFound,
  callerParty,
} from '#/mcp/tooling';
import { clientIdOfAccount } from '#/bridle/domain/chatIdentity';
import { AgentAccessService } from '#/user/agentAccess/domain/agentAccess.service';
import type { IConditionallyListedTool } from '#/mcp/interfaces/conditional-listing.interface';
import { IAuthTokenPayload } from '#/user/auth/domain';
import { McpOauthService, SUBJECT_NOT_YOURS } from './domain/mcpOauth.service';

type AuthedRequest = Request & { user?: IAuthTokenPayload };

/**
 * The in-chat OAuth "Connect" for an MCP server, as a tool (CLEAN-109). It
 * mirrors `POST mcp-servers/:id/oauth/start` and lives in this folder, not in
 * `mcpServer.tool.ts`, because `McpOauthModule` imports `McpServerModule` for
 * the gateway: registering it there would need the import the other way too,
 * and a cycle for one tool is a poor trade.
 *
 * `McpOauthService` does the work — server lookup, discovery, one-time client
 * registration, PKCE state — exactly as for the console. The tool adds only
 * the two things a model needs: which agent the connection belongs to (the
 * caller, unless told otherwise) and what to do with the URL that comes back.
 *
 * Audience `admin`, which is stricter than `person`: registering and
 * connecting MCP servers is an operator's job in the console (`mcp-servers`
 * routes, Owner and Admin). Who connects what (RANCH-8, owner decision C11):
 *
 *  - the Owner, or the assistant acting for itself: any agent, for anybody;
 *  - anybody else: never on the Ranch assistant, whatever the subject, their
 *    own included (someone else's account there would be read in the
 *    Owner's conversations); on another agent they manage, their own
 *    account (`subject` = their id) or the agent-wide connection, never
 *    somebody else's.
 *
 * Who started it is kept with the sign-in, and the callback asks again with
 * that account's role and reach on the day it completes.
 */
@ToolAudience('admin')
@Injectable()
export class McpOauthTool implements IConditionallyListedTool {
  private readonly logger = new Logger(McpOauthTool.name);

  constructor(
    private readonly oauth: McpOauthService,
    private readonly access: AgentAccessService,
  ) {}

  async isListedForRequest(httpRequest: Request): Promise<boolean> {
    return Promise.resolve(callerIsOperator(httpRequest));
  }

  @Tool({
    name: 'start_mcp_oauth',
    topic: ToolTopics.McpServers,
    effect: 'write',
    title: 'Start OAuth for a server',
    template: 'Connect the MCP server «name» with OAuth',
    description:
      'Begin the OAuth connect for an MCP server registered with authType ' +
      'oauth. Returns an authorization URL: give it to the person to open in ' +
      'their browser; they log in at the provider, and the callback stores ' +
      'the token for the agent named by `agentId` (the calling agent when ' +
      'omitted) and wakes it. Without `subject` this is the agent-wide ' +
      'connection everyone who talks to that agent shares. On the Ranch ' +
      'assistant only the Owner connects anything; elsewhere only the Owner ' +
      'connects an account for another person (subject); a person who ' +
      "wants their own account connects from that agent's chat instead, " +
      'where its «server»__connect tool keys the token to them. The link is ' +
      'single-use and expires in ten minutes. Find the server id with ' +
      'list_mcp_servers.',
    parameters: z.object({
      serverId: z
        .string()
        .describe('MCP server id (list_mcp_servers has them)'),
      agentId: z
        .string()
        .optional()
        .describe(
          'Agent that will own the connection. Defaults to the calling agent.',
        ),
      subject: z
        .string()
        .max(200)
        .optional()
        .describe(
          'Whose token this will be (a user id). Omit for the agent-wide connection.',
        ),
    }),
  })
  async startMcpOauth(
    {
      serverId,
      agentId,
      subject,
    }: { serverId: string; agentId?: string; subject?: string },
    _context: unknown,
    httpRequest: AuthedRequest,
  ): Promise<ToolResult> {
    requireOperator(httpRequest);
    const owner = agentId ?? callerAgentId(httpRequest);
    if (!owner) {
      return err(
        'Pass agentId: the token is stored for one agent, and this caller is ' +
          'not an agent. list_agents has the ids.',
      );
    }
    // The token is stored for one agent; a person connects it only for an
    // agent their access lists reach (CLEAN-231).
    //
    // Without `subject` it is the connection everybody who talks to that
    // agent shares: a tool server bound to the agent. For the Ranch
    // assistant that is managing it, and only the Owner does (CLEAN-268).
    // With `subject` it is one person's own account, keyed to them, and
    // changes nothing about the agent: reaching it is enough, as before.
    const reach = await this.access.reachableIds(callerParty(httpRequest));
    const person = callerPerson(httpRequest);
    if (!callerIsOwner(httpRequest)) {
      // Not the Owner (RANCH-8, C11): the Ranch assistant is out whatever
      // the subject, which is what `forChanges` takes out; and a subject is
      // the caller's own or none.
      if (!reach.forChanges().has(owner)) {
        return agentNotFound(httpRequest, owner, 'change');
      }
      const own = person
        ? [
            person.userId,
            clientIdOfAccount({ id: person.userId, role: person.role }),
          ]
        : [];
      if (subject && !own.includes(subject)) return err(SUBJECT_NOT_YOURS);
    } else if (!(subject ? reach : reach.forChanges()).has(owner)) {
      return agentNotFound(httpRequest, owner, 'change');
    }
    try {
      const { authorizeUrl } = await this.oauth.start({
        serverId,
        agentId: owner,
        ...(subject ? { subject } : {}),
        // Asked again at the callback, with that account as it is then.
        startedVia: 'tool',
        startedById: person?.userId ?? null,
      });
      this.logger.log(
        `OAuth connect started through MCP: server=${serverId} agent=${owner} subject=${subject ?? 'agent-wide'}`,
      );
      return ok({
        authorizeUrl,
        agentId: owner,
        subject: subject ?? owner,
        instruction:
          'Send this URL to the person and ask them to open it in their ' +
          'browser and log in at the provider. Once they see "Connected", ' +
          `the token is stored for ${subject ? `subject ${subject} on ` : ''}${owner} — nothing more to call here.`,
      });
    } catch (error) {
      // The service's own refusals — no such server, not oauth, no public
      // URL, no dynamic registration — each name a cause the model can act
      // on; anything else is not ours to interpret and escapes as an error.
      if (!(error instanceof HttpException)) throw error;
      return err(`${error.message} ${nextMove(error.message)}`);
    }
  }
}

/** Turn the service's refusal into the tool call that fixes it. */
function nextMove(message: string): string {
  if (message.includes('not found')) {
    return 'Call list_mcp_servers to find the id.';
  }
  if (message.includes('not OAuth-based')) {
    return 'Set its authType to oauth with update_mcp_server first.';
  }
  return 'Tell the person; this is not something a tool call fixes.';
}
