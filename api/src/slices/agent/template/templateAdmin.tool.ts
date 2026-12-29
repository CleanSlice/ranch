import { forwardRef, Inject, Injectable, Logger } from '@nestjs/common';
import { Request } from 'express';
import { z } from 'zod';
import { Tool, ToolAudience, ToolTopics } from '#mcp';
import {
  BUILT_FROM_NOTE,
  builtFromRefusal,
  callerIsOperator,
  CONFIRM_SENTENCE,
  callerParty,
  confirmed,
  err,
  manageCaller,
  ok,
  requireOperator,
  type ToolResult,
} from '#/mcp/tooling';
import type { IConditionallyListedTool } from '#/mcp/interfaces/conditional-listing.interface';
import type { IAuthTokenPayload } from '#/user/auth/domain';
import { IAgentGateway } from '#/agent/agent/domain/agent.gateway';
import { AgentDeployService } from '#/agent/agent/domain/agentDeploy.service';
import { AgentPermissionService } from '#/agent/agent/domain/agentPermission.service';
import { ILlmGateway } from '#/llm/domain/llm.gateway';
import {
  ITemplateGateway,
  TEMPLATE_AUDIENCES,
  templateModelRefusal,
  type TemplateAudienceTypes,
  type TemplateUseCaseTypes,
} from './domain';
import { TemplateVisibilityService } from './domain/templateVisibility.service';
import {
  TemplateAudienceError,
  TemplateAudienceErrorCodes,
  TemplateAudienceService,
} from './domain/templateAudience.service';
import { templateForTool, templateTextParams } from './templateToolAccess';
import { agentResourceProblems } from '#/agent/pod/domain';

type AuthedRequest = Request & { user?: IAuthTokenPayload };

/**
 * How many agents restart at once in `restart_template_agents`. The same cap
 * as `AgentController.restartByTemplate` — one template can own dozens of
 * agents, and redeploying them all in one burst would swamp the cluster.
 */
const RESTART_CONCURRENCY = 5;

/**
 * The template capabilities the console has and `rancher.tool.ts` lacks
 * (CLEAN-109): create, delete, attach MCP servers, restart every agent of a
 * template. Listing, reading, updating, skills and template files stay in
 * `rancher.tool.ts` — this class only fills the gap.
 *
 * Every call goes through the gateways `TemplateController` and
 * `AgentController` use, and keeps their rules: a template still used by
 * agents cannot be deleted, and a restart-by-template redeploys with the
 * same concurrency cap and reports the same counts.
 *
 * Operator only. A plain agent does not see these tools and cannot call them
 * by name either (`requireOperator` on every method).
 */
@ToolAudience('admin')
@Injectable()
export class TemplateAdminTool implements IConditionallyListedTool {
  private readonly logger = new Logger(TemplateAdminTool.name);

  constructor(
    private templates: ITemplateGateway,
    // AgentModule imports TemplateModule, so the way back is a cycle —
    // forwardRef on both the module import and these two injections.
    @Inject(forwardRef(() => IAgentGateway))
    private agents: IAgentGateway,
    @Inject(forwardRef(() => AgentDeployService))
    private agentDeploy: AgentDeployService,
    private permission: AgentPermissionService,
    // Who sees and who changes a template (RANCH-61). Optional only so the
    // specs that build this tool by hand keep compiling; Nest injects both.
    private visibility?: TemplateVisibilityService,
    private audience?: TemplateAudienceService,
    // The template's model is checked against it (RANCH-64). Optional for
    // the same reason; without it a call that names a model is refused.
    private llms?: ILlmGateway,
  ) {}

  /** The template for this call's party, or the refusal to return (RANCH-61). */
  private templateFor(
    httpRequest: AuthedRequest,
    id: string,
    need: 'see' | 'manage',
  ) {
    return templateForTool(this.visibility, httpRequest, id, need, (missing) =>
      this.templates.findById(missing),
    );
  }

  async isListedForRequest(httpRequest: Request): Promise<boolean> {
    return callerIsOperator(httpRequest);
  }

  @Tool({
    name: 'create_template',
    topic: ToolTopics.Templates,
    effect: 'write',
    title: 'Create a template',
    template:
      'Create a template «name» with image «image» described as «description»',
    description:
      'Create an agent template: the container image and defaults that ' +
      'agents are spawned from. Returns the new template with its id. ' +
      'Attach skills with set_template_skills and MCP servers with ' +
      'set_template_mcps, then create_agent from it.',
    parameters: z.object({
      name: z.string(),
      description: z.string(),
      image: z
        .string()
        .describe('Container image, e.g. ghcr.io/org/agent:latest'),
      defaultConfig: z.record(z.unknown()).optional(),
      defaultResources: z
        .object({ cpu: z.string(), memory: z.string() })
        .optional()
        .describe(
          'CPU and memory as Kubernetes quantities, at least 100m and 512Mi; an agent that uses the browser needs about 2Gi',
        ),
      paddockConfig: z.record(z.unknown()).optional(),
      defaultKnowledgeIds: z
        .array(z.string())
        .optional()
        .describe('Knowledge base ids new agents get by default'),
      ...templateTextParams,
      audience: z
        .enum(['private', 'admins', 'users'])
        .optional()
        .describe(
          'Who sees it: private (the person and the Owner, the default), admins (every Administrator), users (also what the User role gets).',
        ),
      llmCredentialId: z
        .string()
        .optional()
        .describe(
          'The LLM credential agents created from it run on — pick from list_llms. Omit it to let each creation pick one (the Rancher’s model, else the earliest active one).',
        ),
    }),
  })
  async createTemplate(
    args: {
      name: string;
      description: string;
      image: string;
      defaultConfig?: Record<string, unknown>;
      defaultResources?: { cpu: string; memory: string };
      paddockConfig?: Record<string, unknown>;
      defaultKnowledgeIds?: string[];
      useCase?: TemplateUseCaseTypes | null;
      longDescription?: string;
      needs?: string[];
      exampleQuestions?: string[];
      audience?: TemplateAudienceTypes;
      llmCredentialId?: string;
    },
    _context: unknown,
    httpRequest: AuthedRequest,
  ): Promise<ToolResult> {
    requireOperator(httpRequest);
    // A pod set below the request floor would never start (RANCH-67).
    const resourceProblems = args.defaultResources
      ? agentResourceProblems(args.defaultResources)
      : [];
    if (resourceProblems.length > 0) {
      return ok({ error: resourceProblems.join(' ') });
    }
    if (args.llmCredentialId !== undefined) {
      const refusal = this.llms
        ? await templateModelRefusal(this.llms, args.llmCredentialId)
        : 'The LLM credentials cannot be read right now.';
      if (refusal) return ok({ error: refusal });
    }
    // The person the call is made for is its creator (RANCH-61).
    const party = callerParty(httpRequest);
    const template = await this.templates.create({
      ...args,
      createdById: party.kind === 'person' ? party.userId : null,
      audience: args.audience ?? 'private',
    });
    this.logger.log(`Template created through MCP: ${template.id}`);
    return ok({
      ok: true,
      template,
      message:
        `Template «${template.name}» created. Attach skills with ` +
        'set_template_skills, MCP servers with set_template_mcps, then ' +
        `create_agent with templateId=${template.id}.`,
    });
  }

  @Tool({
    name: 'delete_template',
    topic: ToolTopics.Templates,
    effect: 'write',
    title: 'Delete a template',
    template: 'Delete the template «name»',
    destructive: true,
    description:
      'Delete a template. Refused while agents still use it — delete or ' +
      'move those agents first (list_agents shows which template each one ' +
      'uses). Resolve the id with list_templates. ' +
      BUILT_FROM_NOTE +
      ' ' +
      CONFIRM_SENTENCE,
    parameters: z.object({
      id: z.string(),
      confirm: z
        .boolean()
        .describe('Set true only after the person confirmed in the chat.'),
    }),
  })
  async deleteTemplate(
    args: { id: string; confirm?: boolean },
    _context: unknown,
    httpRequest: AuthedRequest,
  ): Promise<ToolResult> {
    requireOperator(httpRequest);
    const { template, refusal } = await this.templateFor(
      httpRequest,
      args.id,
      'manage',
    );
    if (refusal) return refusal;
    const builtFrom = builtFromRefusal(
      httpRequest,
      'template',
      args.id,
      template.name,
    );
    if (builtFrom) return builtFrom;
    const notConfirmed = confirmed(
      args,
      `delete the template «${template.name}»`,
    );
    if (notConfirmed) return notConfirmed;
    // Same rule as the console: a template with agents on it stays.
    const agentCount = await this.templates.countAgents(args.id);
    if (agentCount > 0) {
      return err(
        `Cannot delete template «${template.name}» — ${agentCount} agent` +
          `${agentCount === 1 ? '' : 's'} still using it. Delete those ` +
          'agents (delete_agent) or move them to another template first; ' +
          'list_agents shows which ones they are.',
      );
    }
    await this.templates.delete(args.id);
    this.logger.log(`Template deleted through MCP: ${args.id}`);
    return ok({ id: args.id, message: `Template «${template.name}» deleted.` });
  }

  @Tool({
    name: 'set_template_mcps',
    topic: ToolTopics.Templates,
    effect: 'write',
    title: 'Attach MCP servers to a template',
    template: 'Attach the MCP servers «server list» to the template «name»',
    description:
      'Replace the full set of MCP servers attached to a template. The list ' +
      'is exhaustive — omitted ids are detached (get_template shows the ' +
      'current mcpServerIds, list_mcp_servers the available servers). Agents ' +
      'read the set at deploy time, so existing agents of the template see ' +
      'the change only after restart_template_agents. ' +
      BUILT_FROM_NOTE,
    parameters: z.object({
      id: z.string(),
      mcpServerIds: z
        .array(z.string())
        .describe(
          'FULL desired list of MCP server ids (replaces, not appends)',
        ),
    }),
  })
  async setTemplateMcps(
    { id, mcpServerIds }: { id: string; mcpServerIds: string[] },
    _context: unknown,
    httpRequest: AuthedRequest,
  ): Promise<ToolResult> {
    requireOperator(httpRequest);
    const { template, refusal } = await this.templateFor(
      httpRequest,
      id,
      'manage',
    );
    if (refusal) return refusal;
    // Which servers the assistant is handed, and so where its token goes,
    // is its template's list (CLEAN-271).
    const builtFrom = builtFromRefusal(
      httpRequest,
      'template',
      id,
      template.name,
    );
    if (builtFrom) return builtFrom;
    const updated = await this.templates.setMcps(id, mcpServerIds);
    return ok({
      template: updated,
      message:
        `Template «${updated.name}» now has ${mcpServerIds.length} MCP ` +
        `server${mcpServerIds.length === 1 ? '' : 's'}. Agents inherit the ` +
        'set when they deploy, so running agents of this template keep the ' +
        `old one until restart_template_agents with templateId=${id}.`,
    });
  }

  @Tool({
    name: 'set_template_tools',
    topic: ToolTopics.Templates,
    effect: 'write',
    title: 'Limit the tools a template hands its agents',
    template: 'Give the template «name» only the tools «tool list»',
    description:
      'Limit the Documents MCP tools agents of a template may list and call ' +
      '(CLEAN-209). The list is exhaustive and replaces any prior list; ' +
      'toolNames: null restores every tool, which is the default every ' +
      'template starts with. get_template shows the current toolAllowlist. ' +
      'A pod reads the list when it connects, so running agents of the ' +
      'template see the change after restart_template_agents. ' +
      BUILT_FROM_NOTE,
    parameters: z.object({
      id: z.string(),
      toolNames: z
        .array(z.string())
        .nullable()
        .describe(
          'FULL desired list of tool names (replaces, not appends); null = every tool',
        ),
    }),
  })
  async setTemplateTools(
    { id, toolNames }: { id: string; toolNames: string[] | null },
    _context: unknown,
    httpRequest: AuthedRequest,
  ): Promise<ToolResult> {
    requireOperator(httpRequest);
    const { template, refusal } = await this.templateFor(
      httpRequest,
      id,
      'manage',
    );
    if (refusal) return refusal;
    const builtFrom = builtFromRefusal(
      httpRequest,
      'template',
      id,
      template.name,
    );
    if (builtFrom) return builtFrom;
    const updated = await this.templates.setToolAllowlist(id, toolNames);
    const scope =
      toolNames === null
        ? 'every tool again'
        : `${toolNames.length} tool${toolNames.length === 1 ? '' : 's'} only`;
    return ok({
      template: updated,
      message:
        `Template «${updated.name}» now hands its agents ${scope}. A pod ` +
        'reads the list when it connects, so running agents of this ' +
        `template keep the old one until restart_template_agents with templateId=${id}.`,
    });
  }

  @Tool({
    name: 'restart_template_agents',
    topic: ToolTopics.Templates,
    effect: 'write',
    title: 'Restart every agent of a template',
    template: 'Restart all agents of the template «name»',
    destructive: true,
    description:
      'Restart every agent that uses a template: each one pulls the latest ' +
      'template-owned files and redeploys, keeping its runtime state. At ' +
      'most 5 restart at once. Returns how many restarted, failed and were ' +
      'found in total. An agent the person may not manage is left running ' +
      'and only counted (`skipped`). Interrupts running conversations on ' +
      'those agents. ' +
      CONFIRM_SENTENCE,
    parameters: z.object({
      templateId: z.string(),
      confirm: z
        .boolean()
        .describe('Set true only after the person confirmed in the chat.'),
    }),
  })
  async restartTemplateAgents(
    args: { templateId: string; confirm?: boolean },
    _context: unknown,
    httpRequest: AuthedRequest,
  ): Promise<ToolResult> {
    requireOperator(httpRequest);
    const { templateId } = args;
    const { template, refusal } = await this.templateFor(
      httpRequest,
      templateId,
      'manage',
    );
    if (refusal) return refusal;
    const notConfirmed = confirmed(
      args,
      `restart every agent of the template «${template.name}»`,
    );
    if (notConfirmed) return notConfirmed;

    const found = await this.agents.findByTemplateId(templateId);
    // Restarting an agent is managing it (CLEAN-232): an Admin restarting a
    // template must not restart the Ranch admin agent along with it. What
    // was left out is counted, never named.
    const caller = manageCaller(httpRequest);
    const allowed = await Promise.all(
      found.map((agent) => this.permission.canManage(caller, agent)),
    );
    const agents = found.filter((_, i) => allowed[i]);
    const skipped = found.length - agents.length;
    const skippedNote =
      skipped > 0
        ? ` ${skipped} agent${skipped === 1 ? '' : 's'} of this template ` +
          `${skipped === 1 ? 'was' : 'were'} left running: this account ` +
          'cannot manage ' +
          (skipped === 1 ? 'it.' : 'them.')
        : '';
    if (agents.length === 0) {
      return ok({
        restarted: 0,
        failed: 0,
        total: 0,
        skipped,
        message:
          (found.length === 0
            ? `No agents use template «${template.name}» — nothing to restart.`
            : 'Nothing was restarted.') + skippedNote,
      });
    }

    // Mirrors AgentController.restartByTemplate: a small worker pool over the
    // agent list, one failure never stops the others.
    let index = 0;
    let restarted = 0;
    let failed = 0;
    const worker = async (): Promise<void> => {
      while (index < agents.length) {
        const agent = agents[index++];
        try {
          await this.agentDeploy.restartAgent(agent.id);
          restarted += 1;
        } catch (e) {
          failed += 1;
          this.logger.warn(
            `Restart-by-template ${templateId}: agent ${agent.id} failed — ${(e as Error).message}`,
          );
        }
      }
    };
    const workers = Math.min(RESTART_CONCURRENCY, agents.length);
    await Promise.all(Array.from({ length: workers }, () => worker()));

    this.logger.log(
      `Restart-by-template ${templateId} through MCP: ${restarted} restarted, ${failed} failed of ${agents.length} total, ${skipped} skipped`,
    );
    return ok({
      restarted,
      failed,
      total: agents.length,
      skipped,
      message:
        `${restarted} of ${agents.length} agent${agents.length === 1 ? '' : 's'} ` +
        `of template «${template.name}» restarting` +
        (failed > 0
          ? `; ${failed} failed — get_agent_status on each to see why, then restart_agent one by one.`
          : '. They will boot shortly; get_agent_status to follow.') +
        skippedNote,
    });
  }

  @Tool({
    name: 'set_template_audience',
    topic: ToolTopics.Templates,
    effect: 'write',
    title: 'Change who sees a template',
    template: 'Offer the template «name» to users',
    // `agents: "deny"` takes Users' agents away, like set_user_templates.
    destructive: true,
    description:
      'Change who sees a template (RANCH-61): private (its creator and the ' +
      'Owner), admins (every Administrator), users (also what the User role ' +
      'gets). Only its creator or the Owner may. Lowering it from users while ' +
      'Users own agents built from it changes nothing and names those agents: ' +
      'ask the person whether to keep them or deny them, then call again with ' +
      'agents: "keep" or "deny". Denying also needs confirm: true. ' +
      BUILT_FROM_NOTE,
    parameters: z.object({
      id: z.string(),
      audience: z.enum(['private', 'admins', 'users']),
      agents: z.enum(['keep', 'deny']).optional(),
      confirm: z
        .boolean()
        .optional()
        .describe(
          'Set true only after the person confirmed denying the agents.',
        ),
    }),
  })
  async setTemplateAudience(
    args: {
      id: string;
      audience: TemplateAudienceTypes;
      agents?: 'keep' | 'deny';
      confirm?: boolean;
    },
    _context: unknown,
    httpRequest: AuthedRequest,
  ): Promise<ToolResult> {
    requireOperator(httpRequest);
    if (!TEMPLATE_AUDIENCES.includes(args.audience)) {
      return err('audience must be private, admins or users.');
    }
    const { template, refusal } = await this.templateFor(
      httpRequest,
      args.id,
      'manage',
    );
    if (refusal) return refusal;
    const builtFrom = builtFromRefusal(
      httpRequest,
      'template',
      args.id,
      template.name,
    );
    if (builtFrom) return builtFrom;
    if (args.agents === 'deny') {
      const notYet = confirmed(
        args,
        `deny the Users' agents built from «${template.name}» to their owners`,
      );
      if (notYet) return notYet;
    }
    if (!this.audience)
      return err('Changing the audience is not available here.');
    try {
      const saved = await this.audience.change(
        callerParty(httpRequest),
        template,
        {
          audience: args.audience,
          agents: args.agents,
        },
      );
      return ok({
        id: saved.id,
        audience: saved.audience,
        message: `«${saved.name}» is now seen by: ${AUDIENCE_WORDS[saved.audience]}.`,
      });
    } catch (e) {
      if (
        e instanceof TemplateAudienceError &&
        e.code === TemplateAudienceErrorCodes.HasUserAgents
      ) {
        return ok({
          changed: false,
          agents: e.agents,
          message:
            `Users have agents built from «${template.name}»: ` +
            (e.agents ?? [])
              .map((a) => `«${a.name}» (${a.ownerName ?? a.ownerId})`)
              .join(', ') +
            '. Ask the person whether to keep them or deny them, then call again with agents: "keep" or "deny".',
        });
      }
      throw e;
    }
  }
}

const AUDIENCE_WORDS: Record<TemplateAudienceTypes, string> = {
  private: 'its creator and the Owner',
  admins: 'every Administrator',
  users: 'every Administrator, and Users by default',
};
