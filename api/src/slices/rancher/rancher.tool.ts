import { Injectable, Logger } from '@nestjs/common';
import { Request } from 'express';
import { z } from 'zod';
import { Tool, ToolAudience, ToolTopics } from '#mcp';
import {
  agentNotFound,
  BUILT_FROM_NOTE,
  builtFromRefusal,
  isBuiltIntoAssistant,
  callerIsOperator,
  callerIsOwner,
  callerParty,
  callerPerson,
  CONFIRM_SENTENCE,
  confirmed,
  manageCaller,
  managesByGrantOnly,
  ok,
  operatorOnly,
  OWNER_MANAGED_MARK,
  OWNER_MANAGED_NOTE,
  OWNER_ONLY_REASON,
  requireOperator,
  requireOwner,
  requirePersonOrOperator,
  stripSecrets,
  ACCESS_SCOPE_NOTE,
  accessScope,
} from '#/mcp/tooling';
import { AgentAccessService } from '#/user/agentAccess/domain/agentAccess.service';
import { IAgentPinGateway } from '#/agent/pin/domain/agentPin.gateway';
import { isPinnedFor } from '#/agent/pin/domain/pinRule';
import {
  toGrantedView,
  toReaderView,
} from '#/agent/agent/domain/agentReaderView';
import type { IAgentData } from '#/agent/agent/domain/agent.types';
import { IAgentGateway } from '#/agent/agent/domain';
import { AgentPermissionService } from '#/agent/agent/domain/agentPermission.service';
import { AgentDeployService } from '#/agent/agent/domain/agentDeploy.service';
import {
  AssistantBuildRefusal,
  AssistantPromotionService,
} from '#/agent/assistantBuild/domain/assistantPromotion.service';
import { TemplateVisibilityService } from '#/agent/template/domain/templateVisibility.service';
import { agentResourceProblems } from '#/agent/pod/domain';
import {
  templateForTool,
  templatesForTool,
  templateTextParams,
} from '#/agent/template/templateToolAccess';
import {
  ITemplateGateway,
  templateModelRefusal,
  type TemplateUseCaseTypes,
} from '#/agent/template/domain';
import { ITemplateFileGateway } from '#/agent/templateFile/domain';
import { ILlmGateway, llmAsRead } from '#/llm/domain';
import { ISkillGateway, SKILL_GROUPS, type SkillGroup } from '#/skill/domain';
import {
  ISettingGateway,
  describeSettingCatalog,
  findSettingDefinition,
  assistantSettingDrift,
  nearestSettingDefinition,
  ownerOnlySettingRefusal,
  readingSettingsAsShown,
  settingAsRead,
  settingValueRefusal,
  SETTING_VALUE_REFUSED_REASON,
  writeSettingBy,
} from '#/setting/domain';
import { IUsageGateway } from '#/usage/domain';
import { IFileGateway } from '#/agent/file/domain';
import { IAuthTokenPayload } from '#/user/auth/domain';
import { RancherService } from './domain/rancher.service';
import { rancherStatusFor } from './domain/rancherStatusView';
import { SHARE_DESCRIPTION_MAX } from '#/agent/shareLink/domain';

/**
 * The agent's config with its description set, or removed when there is none.
 * The description is one key of a bag the pod also reads, so everything else
 * in it is carried over untouched.
 */
function withDescription(
  config: Record<string, unknown> | null | undefined,
  description: string | null,
): Record<string, unknown> {
  const { description: _previous, ...rest } = config ?? {};
  const text = description?.trim();
  return text ? { ...rest, description: text } : rest;
}

/** What list_templates and get_template answer beside the image and defaults (RANCH-117). */
const TEMPLATE_READ_NOTE =
  'The texts people read when they choose a template for a new agent are ' +
  'description, useCase, longDescription, needs and exampleQuestions. ' +
  '`official` means the template is offered to Users. `assistantOwn` marks ' +
  "the Ranch assistant's own template, which is not for ordinary agents.";

/**
 * The original Ranch management tools — agents, templates, skills, LLM
 * credentials, files, usage, settings. Audience `admin`: every console
 * route these mirror admits Owner and Admin, or states no role at all. The
 * check is the shared `requireOperator`, which since CLEAN-232 asks who the
 * call is made for, not only what the agent's token carries. The class has
 * no listing hook of its own; the audience hides it from everyone else.
 *
 * Three tools differ from the class (CLEAN-232). `restart_agent` and
 * `update_agent` act on one agent and are `manage-agent`: each call asks
 * `AgentPermissionService` about the agent it names and answers "not found"
 * for one the caller may not manage. `set_agent_admin` is `owner`, like the
 * console route. `create_agent` stays `admin` and records who created the
 * agent.
 *
 * `list_agents` and `get_agent` are `reader` (CLEAN-231): any signed-in
 * person, as well as an operator. They show a caller the agents their
 * access lists reach, each as that caller may read it, which is what lets a
 * User turn a name into an id for the tools they do have.
 */
@ToolAudience('admin')
@Injectable()
export class RancherTool {
  private readonly logger = new Logger(RancherTool.name);

  constructor(
    private readonly agents: IAgentGateway,
    private readonly agentDeploy: AgentDeployService,
    private readonly templates: ITemplateGateway,
    private readonly templateFiles: ITemplateFileGateway,
    private readonly llms: ILlmGateway,
    private readonly skills: ISkillGateway,
    private readonly settings: ISettingGateway,
    private readonly usage: IUsageGateway,
    private readonly files: IFileGateway,
    private readonly rancher: RancherService,
    private readonly permission: AgentPermissionService,
    private readonly access: AgentAccessService,
    private readonly pins: IAgentPinGateway,
    // Who sees and who changes a template (RANCH-61). Optional only so the
    // specs that build this tool by hand keep compiling; Nest injects it.
    private readonly templateVisibility?: TemplateVisibilityService,
    // Which agent is the assistant (RANCH-79). Optional for the same reason.
    private readonly promotion?: AssistantPromotionService,
  ) {}

  private promotionService(): AssistantPromotionService {
    if (!this.promotion) throw new Error('AssistantPromotionService missing');
    return this.promotion;
  }

  /** A template for this call's party, or the refusal to return (RANCH-61). */
  private templateFor(
    httpRequest: Request,
    id: string,
    need: 'see' | 'manage',
  ) {
    return templateForTool(
      this.templateVisibility,
      httpRequest,
      id,
      need,
      (missing) => this.templates.findById(missing),
      (missing) => ok({ error: `Template ${missing} not found` }),
    );
  }

  /**
   * Agents as this caller reads them through `list_agents` and `get_agent`
   * (CLEAN-231), the way `GET /agents` answers the same person: whole for a
   * caller who may manage the agent, its reader view otherwise (no config,
   * no credential or knowledge binding, no deploy history), `pinned` as the
   * person's own pin, and the bare creator id for operators only. Every
   * person is told whether they made the agent (`createdByMe`, CLEAN-259),
   * so the assistant can say "your agent" to a User without naming anybody.
   *
   * The Ranch admin agent carries `managedBy: 'owner'` for everybody who
   * may not manage it, an Admin included (CLEAN-263): the row is where the
   * model learns that restarting, stopping or changing this one is not this
   * person's, before it tries. The Owner and the agent acting for itself
   * manage it and get no mark. A field of the tools only: the routes'
   * `AgentDto` is not touched.
   */
  private async asReadBy(agents: IAgentData[], httpRequest: Request) {
    const caller = manageCaller(httpRequest);
    const person = callerPerson(httpRequest);
    const pinned =
      person && agents.length > 0
        ? await this.pins.pinnedIds(person.userId)
        : new Set<string>();
    const operator = callerIsOperator(httpRequest);
    return Promise.all(
      agents.map(async (agent) => {
        const manages = await this.permission.canManage(caller, agent);
        const view = manages ? agent : toReaderView(agent);
        const { createdById, ...rest } = view;
        return {
          ...rest,
          ...(agent.isAdmin && !manages
            ? { managedBy: OWNER_MANAGED_MARK }
            : {}),
          // Never the Ranch assistant: it is first as it is (CLEAN-269).
          pinned: isPinnedFor(agent, pinned),
          createdByMe:
            !!person && !!createdById && createdById === person.userId,
          ...(operator ? { createdById } : {}),
        };
      }),
    );
  }

  // ─── Platform ────────────────────────────────────────────────────────

  @Tool({
    name: 'get_rancher_status',
    topic: ToolTopics.Platform,
    effect: 'read',
    title: 'Rancher setup status',
    template: 'Is the Rancher setup complete?',
    description:
      'The Rancher setup wizard state: is there an LLM credential, the special Rancher template, an admin agent (`hasAdmin`), and S3 configured. `admin` is the Ranch admin agent as the person asking may read it: absent for somebody who has no access to it, without its configuration for an Admin. Also `local` (the API runs from a checkout beside the bundled services), `rancherLlm` (the model the Rancher uses: id, provider, model, label, never a key) and `templateSeeded` (the template has its files). Read-only; the console shows the same stepper.',
    parameters: z.object({}),
  })
  async getRancherStatus(
    _args: Record<string, never>,
    _context: unknown,
    httpRequest: Request & { user?: IAuthTokenPayload },
  ) {
    requireOperator(httpRequest);
    const status = await this.rancher.getStatus();
    // The same rule as GET /rancher/status (CLEAN-231): the agent is named
    // by its flag, so the lists and the manage rule are asked here.
    let reaches = false;
    let manages = false;
    if (status.admin) {
      reaches = await this.access.reaches(
        callerParty(httpRequest),
        status.admin.id,
      );
      manages =
        reaches &&
        (await this.permission.canManage(
          manageCaller(httpRequest),
          status.admin,
        ));
    }
    // The Owner is told when the assistant runs on settings that are not
    // the current ones (CLEAN-271): keys only, never a value.
    const settingsDrift = callerIsOwner(httpRequest)
      ? (await assistantSettingDrift()).map((row) => ({
          setting: `${row.group}.${row.name}`,
          change: row.change,
          changedAt: row.changedAt,
        }))
      : undefined;
    return ok({
      ...rancherStatusFor(status, { reaches, manages }),
      ...(settingsDrift?.length
        ? {
            settingsDrift,
            settingsDriftNote:
              'These settings were changed by somebody else. The assistant ' +
              'keeps the values the Owner approved until ' +
              'apply_settings_to_assistant.',
          }
        : {}),
    });
  }

  // ─── Agents ──────────────────────────────────────────────────────────

  @ToolAudience('reader')
  @Tool({
    name: 'list_agents',
    topic: ToolTopics.Agents,
    effect: 'read',
    title: 'List agents',
    template: 'List all agents and their status',
    description:
      'List the agents the person asking can use, with their id, name, ' +
      'status, template and resources, and whether that person pinned ' +
      'them. Use it to turn a name into the id the other tools take. An ' +
      'agent the person may manage comes with its configuration; any ' +
      'other comes without it. `createdByMe` is true for an agent the ' +
      'person asking created: that one is theirs, and they may manage it ' +
      'whatever their role. An agent marked `managedBy: "owner"` is the ' +
      'Ranch assistant: only the Owner can restart, stop or change it, so ' +
      'call no tool that does on it for this person, and say so instead. ' +
      'For anybody but the Owner this list may be narrowed by access: ' +
      'agents the person has no access to are not listed at all, so it is ' +
      'the agents this person can use, never every agent of the ' +
      'installation. Do not give its length as the number of agents ' +
      'there are, and do not name or guess at others.',
    parameters: z.object({}),
  })
  async listAgents(
    _args: Record<string, never>,
    _context: unknown,
    httpRequest: Request & { user?: IAuthTokenPayload },
  ) {
    requirePersonOrOperator(httpRequest);
    const reach = await this.access.reachableIds(callerParty(httpRequest));
    const items = reach.filter(await this.agents.findAll(), (a) => a.id);
    return ok(await this.asReadBy(items, httpRequest));
  }

  @ToolAudience('reader')
  @Tool({
    name: 'get_agent',
    topic: ToolTopics.Agents,
    effect: 'read',
    title: 'Show an agent',
    template: 'Show the agent «name»',
    description:
      'Get a single agent by id, among the ones the person asking can use: ' +
      'current status, template and resources, whether the person asking ' +
      'created it (`createdByMe`), and for a person who may manage it ' +
      'also its workflowId and config. `managedBy: "owner"` marks the Ranch ' +
      'assistant for anybody but the Owner: only the Owner can restart, ' +
      'stop or change it.',
    parameters: z.object({
      id: z.string().describe('Agent id, e.g. agent-abc123'),
    }),
  })
  async getAgent(
    { id }: { id: string },
    _context: unknown,
    httpRequest: Request & { user?: IAuthTokenPayload },
  ) {
    requirePersonOrOperator(httpRequest);
    const agent = await this.agents.findById(id);
    // One answer for an agent that does not exist and one this person's
    // access lists hide.
    if (
      !agent ||
      !(await this.access.reaches(callerParty(httpRequest), agent.id))
    ) {
      return agentNotFound(httpRequest, id);
    }
    return ok((await this.asReadBy([agent], httpRequest))[0]);
  }

  @ToolAudience('manage-agent')
  @Tool({
    name: 'restart_agent',
    topic: ToolTopics.Agents,
    effect: 'write',
    title: 'Restart an agent',
    template: 'Restart the agent «name»',
    description:
      'Restart an agent pod. Use after editing its files or LLM credential ' +
      'to apply changes. ' +
      OWNER_MANAGED_NOTE,
    parameters: z.object({
      id: z.string(),
    }),
  })
  async restartAgent(
    { id }: { id: string },
    _context: unknown,
    httpRequest: Request & { user?: IAuthTokenPayload },
  ) {
    const agent = await this.permission.manageable(
      manageCaller(httpRequest),
      id,
    );
    if (!agent) return agentNotFound(httpRequest, id);
    // Fire-and-forget the real restart flow (template resync → cancel old
    // workflow → deploy). A bare status write here would leave the agent
    // stuck in 'deploying' with no new pod until drift detection failed it.
    void this.agentDeploy.restartAgent(id).catch((err) => {
      this.logger.warn(
        `restart_agent tool: restart failed for ${id}: ${(err as Error).message}`,
      );
    });
    return ok({
      ok: true,
      agentId: id,
      message: 'Restart started — the agent pod will be replaced shortly.',
    });
  }

  @Tool({
    name: 'create_agent',
    topic: ToolTopics.Agents,
    effect: 'write',
    title: 'Create an agent',
    template:
      'Create an agent «name» from the template «template» using the LLM credential «credential»',
    description:
      'Create and deploy a new agent from a template. Seeds template files, ' +
      'syncs skills and starts the first deploy — the agent will appear as ' +
      '"deploying" and boot shortly. Optionally bind knowledge bases right ' +
      'away via knowledgeIds.',
    parameters: z.object({
      name: z.string().describe('Human-readable agent name'),
      templateId: z.string().describe('Template id — pick from list_templates'),
      llmCredentialId: z
        .string()
        .optional()
        .describe('LLM credential id — pick from list_llms'),
      knowledgeIds: z
        .array(z.string())
        .optional()
        .describe('Knowledge base ids to bind (list_knowledges for the list)'),
      isAdmin: z
        .boolean()
        .optional()
        .describe(
          'Create it as the Ranch assistant (Owner only; the current one becomes an ordinary agent). The first call answers what it would be built from, with a fingerprint: show that to the Owner, then call again with fingerprint and confirm: true.',
        ),
      fingerprint: z
        .string()
        .optional()
        .describe(
          'With isAdmin: the fingerprint of the list the Owner was shown',
        ),
      confirm: z
        .boolean()
        .optional()
        .describe(
          'With isAdmin: true only after the Owner agreed in the chat.',
        ),
    }),
  })
  async createAgent(
    {
      name,
      templateId,
      llmCredentialId,
      knowledgeIds,
      isAdmin,
      fingerprint,
      confirm,
    }: {
      name: string;
      templateId: string;
      llmCredentialId?: string;
      knowledgeIds?: string[];
      isAdmin?: boolean;
      fingerprint?: string;
      confirm?: boolean;
    },
    _context: unknown,
    httpRequest: Request & { user?: IAuthTokenPayload },
  ) {
    requireOperator(httpRequest);
    // Which agent is the Ranch admin agent is the Owner's decision, here as
    // on set_agent_admin and on the console route (CLEAN-232).
    if (isAdmin === true && !callerIsOwner(httpRequest)) {
      return ok({
        error:
          'Only the Owner can make an agent the Ranch admin agent. Create ' +
          'it without isAdmin; the Owner can promote it afterwards.',
      });
    }
    // Friendly precheck — a bad templateId would otherwise surface as an
    // opaque foreign-key error from the DB layer. Only a template this party
    // can see (RANCH-61); any other reads as missing.
    const { refusal } = await templateForTool(
      this.templateVisibility,
      httpRequest,
      templateId,
      'see',
      (id) => this.templates.findById(id),
      (id) =>
        ok({
          error: `Template ${id} not found — pick one from list_templates`,
        }),
    );
    if (refusal) return refusal;
    // The creator is the person this call is made for, as the acting token
    // proved them; a trusted party (the agent on its own schedule) leaves
    // none. Written once, here: update_agent cannot change it.
    const input = {
      name,
      templateId,
      llmCredentialId,
      knowledgeIds,
      createdById: callerPerson(httpRequest)?.userId ?? null,
    };
    if (isAdmin === true) {
      // The same acceptance and the same steps as set_agent_admin (RANCH-79).
      if (fingerprint) {
        const unconfirmed = confirmed(
          { confirm },
          `create «${name}» as the Ranch assistant, with the standing of the Owner; the current assistant becomes an ordinary agent and is restarted`,
        );
        if (unconfirmed) return unconfirmed;
      }
      try {
        const change = await this.promotionService().createAsAssistant(input, {
          fingerprint,
        });
        return ok({
          ok: true,
          agent: change.agent,
          previousId: change.previousId,
          ...(change.notice && { notice: change.notice }),
          message:
            'Agent created as the Ranch assistant; its first start began.',
        });
      } catch (e) {
        return buildRefusal(e);
      }
    }
    const created = await this.agentDeploy.createAgent(input);
    return ok({
      ok: true,
      agent: created,
      message:
        'Agent created — first deploy started, it will boot shortly. ' +
        'Knowledge bindings (if any) are baked into this deploy.',
    });
  }

  @ToolAudience('manage-agent')
  @Tool({
    name: 'update_agent',
    topic: ToolTopics.Agents,
    effect: 'write',
    title: 'Update an agent',
    template: 'Change the agent «name»: «what to change»',
    description:
      'Update an agent: rename, describe, switch LLM credential, or bind ' +
      'knowledge bases. knowledgeIds REPLACES the full list (fetch current via ' +
      'get_agent first). Binding/credential changes apply on the next ' +
      'restart — offer restart_agent. The credential and the knowledge ' +
      'bases are an Owner’s or Admin’s to change: for anybody else only ' +
      'the name and the description are, and a call that names the other ' +
      'two is refused whole. ' +
      OWNER_MANAGED_NOTE,
    parameters: z.object({
      id: z.string(),
      name: z.string().optional(),
      description: z
        .string()
        .max(SHARE_DESCRIPTION_MAX)
        .nullable()
        .optional()
        .describe(
          'What the agent is for, in a sentence or two. Shown on its A2A ' +
            'card and to people who open its share link. null or empty ' +
            "falls back to the template's description",
        ),
      llmCredentialId: z
        .string()
        .nullable()
        .optional()
        .describe('LLM credential id; null detaches the credential'),
      knowledgeIds: z
        .array(z.string())
        .optional()
        .describe(
          'FULL desired list of knowledge base ids (replaces, not appends)',
        ),
    }),
  })
  async updateAgent(
    {
      id,
      name,
      description,
      llmCredentialId,
      knowledgeIds,
    }: {
      id: string;
      name?: string;
      description?: string | null;
      llmCredentialId?: string | null;
      knowledgeIds?: string[];
    },
    _context: unknown,
    httpRequest: Request & { user?: IAuthTokenPayload },
  ) {
    const existing = await this.permission.manageable(
      manageCaller(httpRequest),
      id,
    );
    if (!existing) return agentNotFound(httpRequest, id);
    // Which model credential an agent spends and which knowledge bases it
    // reads are bindings to things only an operator can list (`list_llms`,
    // `list_knowledges` are `admin`), and the reader view keeps both from
    // everybody else. A person here by the assistant setting alone renames
    // and describes; a call naming either binding changes nothing at all.
    if (llmCredentialId !== undefined) {
      const refusal = operatorOnly(
        httpRequest,
        existing,
        'Changing the model credential of an agent (llmCredentialId)',
      );
      if (refusal) return refusal;
    }
    if (knowledgeIds !== undefined) {
      const refusal = operatorOnly(
        httpRequest,
        existing,
        'Changing the knowledge bases of an agent (knowledgeIds)',
      );
      if (refusal) return refusal;
    }
    const updated = await this.agents.update(id, {
      name,
      llmCredentialId,
      knowledgeIds,
      ...(description !== undefined && {
        config: withDescription(existing.config, description),
      }),
    });
    const needsRestart =
      knowledgeIds !== undefined || llmCredentialId !== undefined;
    return ok({
      ok: true,
      // The whole row for whoever manages the agent by role or by having
      // made it; what a reader gets for a person the setting let in.
      agent: managesByGrantOnly(httpRequest, existing)
        ? toGrantedView(updated)
        : updated,
      ...(needsRestart && {
        notice:
          'Saved. Knowledge/credential changes apply on the next start — ' +
          'a restart is required. Tell the user and offer restart_agent.',
      }),
    });
  }

  @ToolAudience('owner')
  @Tool({
    name: 'get_agent_built_from',
    topic: ToolTopics.Agents,
    effect: 'read',
    title: 'See what an agent is built from',
    template: 'Show what «name» is built from',
    description:
      'What an agent is built from, with a fingerprint of it: its template, skills, tool servers (address, and whether a credential is stored), model credential, knowledge bases, the names of its secrets, its channels and the files a restart keeps. Owner only. Show it to the Owner before set_agent_admin, which takes the fingerprint back. Never holds a secret.',
    parameters: z.object({
      id: z.string().describe('Agent id'),
    }),
  })
  async getAgentBuiltFrom(
    { id }: { id: string },
    _context: unknown,
    httpRequest: Request & { user?: IAuthTokenPayload },
  ) {
    requireOwner(httpRequest);
    return ok(await this.promotionService().builtFrom(id));
  }

  @ToolAudience('owner')
  @Tool({
    name: 'set_agent_admin',
    topic: ToolTopics.Agents,
    effect: 'write',
    title: 'Make an agent the Ranch admin',
    template: 'Make «name» the Ranch admin agent',
    destructive: true,
    description:
      'Make an agent the Ranch assistant (enabled: true) or an ordinary agent again (enabled: false). Owner only: the assistant acts with the standing of the Owner. One assistant at a time: the previous one becomes an ordinary agent, and both are restarted. Promotion needs the fingerprint of get_agent_built_from as the Owner was shown it; without it, or when the build changed since, the answer carries the list as it is now and nothing changes. ' +
      CONFIRM_SENTENCE,
    parameters: z.object({
      id: z.string(),
      enabled: z.boolean(),
      fingerprint: z
        .string()
        .optional()
        .describe(
          'With enabled: true, the fingerprint of the list the Owner was shown',
        ),
      confirm: z
        .boolean()
        .describe('Set true only after the person confirmed in the chat.'),
    }),
  })
  async setAgentAdmin(
    args: {
      id: string;
      enabled: boolean;
      fingerprint?: string;
      confirm?: boolean;
    },
    _context: unknown,
    httpRequest: Request & { user?: IAuthTokenPayload },
  ) {
    requireOwner(httpRequest);
    const { id, enabled, fingerprint } = args;
    const promotion = this.promotionService();
    const agent = await this.agents.findById(id);
    if (!agent) return ok({ error: `Agent ${id} not found` });
    // The same method as the console routes, so both leave the same state
    // (RANCH-79). A promotion that names no fingerprint is answered with the
    // list before any confirmation: there is nothing to say yes to yet.
    if (!enabled || fingerprint) {
      const unconfirmed = confirmed(
        args,
        enabled
          ? `make «${agent.name}» the Ranch assistant, with the standing of the Owner, and restart it; the current assistant becomes an ordinary agent and is restarted too`
          : `make «${agent.name}» an ordinary agent again and restart it; Ranch has no assistant until another agent is promoted`,
      );
      if (unconfirmed) return unconfirmed;
    }
    try {
      const change = enabled
        ? await promotion.promote(id, fingerprint)
        : await promotion.demote(id);
      return ok({
        agent: change.agent,
        previousId: change.previousId,
        ...(change.notice && { notice: change.notice }),
      });
    } catch (e) {
      return buildRefusal(e);
    }
  }

  // ─── Templates ───────────────────────────────────────────────────────

  @Tool({
    name: 'list_templates',
    topic: ToolTopics.Templates,
    effect: 'read',
    title: 'List templates',
    template: 'List all agent templates',
    description:
      'List all agent templates (image + defaults that pods are spawned from). ' +
      TEMPLATE_READ_NOTE,
    parameters: z.object({}),
  })
  async listTemplates(
    _args: Record<string, never>,
    _context: unknown,
    httpRequest: Request & { user?: IAuthTokenPayload },
  ) {
    requireOperator(httpRequest);
    // Only what this party sees, with its audience and creator (RANCH-61).
    return ok(
      await templatesForTool(this.templateVisibility, httpRequest, () =>
        this.templates.findAll(),
      ),
    );
  }

  @Tool({
    name: 'get_template',
    topic: ToolTopics.Templates,
    effect: 'read',
    title: 'Show a template',
    template: 'Show the template «name»',
    description:
      'Get a template by id, including image, defaultResources, and attached skill ids. ' +
      TEMPLATE_READ_NOTE,
    parameters: z.object({ id: z.string() }),
  })
  async getTemplate(
    { id }: { id: string },
    _context: unknown,
    httpRequest: Request & { user?: IAuthTokenPayload },
  ) {
    requireOperator(httpRequest);
    const { template, refusal } = await this.templateFor(
      httpRequest,
      id,
      'see',
    );
    if (refusal) return refusal;
    return ok(
      this.templateVisibility
        ? await this.templateVisibility.presentOne(
            callerParty(httpRequest),
            template,
          )
        : template,
    );
  }

  @Tool({
    name: 'set_template_skills',
    topic: ToolTopics.Templates,
    effect: 'write',
    title: 'Set template skills',
    template: 'Give the template «name» the skills «skill list»',
    description:
      'Replace the full set of skills attached to a template. The list is exhaustive — omitted ids are detached. ' +
      BUILT_FROM_NOTE,
    parameters: z.object({
      id: z.string(),
      skillIds: z.array(z.string()),
    }),
  })
  async setTemplateSkills(
    {
      id,
      skillIds,
    }: {
      id: string;
      skillIds: string[];
    },
    _context: unknown,
    httpRequest: Request & { user?: IAuthTokenPayload },
  ) {
    requireOperator(httpRequest);
    const owned = await this.templateFor(httpRequest, id, 'manage');
    if (owned.refusal) return owned.refusal;
    // Which skills the assistant's template ships is what the assistant is
    // told at its next restart (CLEAN-271): attaching one is as much a
    // change as editing one.
    if (isBuiltIntoAssistant(httpRequest, 'template', id)) {
      return builtFromRefusal(
        httpRequest,
        'template',
        id,
        (await this.templates.findById(id))?.name,
      );
    }
    return ok(await this.templates.setSkills(id, skillIds));
  }

  @Tool({
    name: 'update_template',
    topic: ToolTopics.Templates,
    effect: 'write',
    title: 'Update a template',
    template: 'Change the template «name»: «what to change»',
    description:
      'Update template fields in place. Pass only the fields you want to change. ' +
      'Useful for editing defaultConfig, paddockConfig (passThreshold, scenarios, ' +
      'maxIterations, etc.), name, image, defaultResources, ' +
      'llmCredentialId (the model agents created from it run on; null lets ' +
      'each creation pick one), or the texts people read when they choose a ' +
      'template for a new agent: description ("" clears it), useCase, ' +
      'longDescription, needs and exampleQuestions. ' +
      BUILT_FROM_NOTE,
    parameters: z.object({
      id: z.string(),
      name: z.string().optional(),
      description: z.string().optional(),
      image: z.string().optional(),
      defaultConfig: z.record(z.unknown()).optional(),
      defaultResources: z
        .object({ cpu: z.string(), memory: z.string() })
        .optional()
        .describe(
          'CPU and memory as Kubernetes quantities, at least 100m and 512Mi; an agent that uses the browser needs about 2Gi',
        ),
      paddockConfig: z.record(z.unknown()).optional(),
      llmCredentialId: z
        .string()
        .nullable()
        .optional()
        .describe('LLM credential id — pick from list_llms; null clears it'),
      ...templateTextParams,
    }),
  })
  async updateTemplate(
    {
      id,
      ...patch
    }: {
      id: string;
      name?: string;
      description?: string;
      image?: string;
      defaultConfig?: Record<string, unknown>;
      defaultResources?: { cpu: string; memory: string };
      paddockConfig?: Record<string, unknown>;
      llmCredentialId?: string | null;
      useCase?: TemplateUseCaseTypes | null;
      longDescription?: string;
      needs?: string[];
      exampleQuestions?: string[];
    },
    _context: unknown,
    httpRequest: Request & { user?: IAuthTokenPayload },
  ) {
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
    // A pod set below the request floor would never start (RANCH-67).
    const resourceProblems = patch.defaultResources
      ? agentResourceProblems(patch.defaultResources)
      : [];
    if (resourceProblems.length > 0) {
      return ok({ error: resourceProblems.join(' ') });
    }
    const modelRefusal = await templateModelRefusal(
      this.llms,
      patch.llmCredentialId,
    );
    if (modelRefusal) return ok({ error: modelRefusal });
    const updated = await this.templates.update(id, patch);
    return ok(updated);
  }

  @Tool({
    name: 'list_template_files',
    topic: ToolTopics.Templates,
    effect: 'read',
    title: 'List template files',
    template: 'List the files of the template «name»',
    description:
      "List files stored in a template's S3 prefix (templates/{id}/). These are " +
      'seeded into every new agent that uses this template.',
    parameters: z.object({ id: z.string() }),
  })
  async listTemplateFiles(
    { id }: { id: string },
    _context: unknown,
    httpRequest: Request & { user?: IAuthTokenPayload },
  ) {
    requireOperator(httpRequest);
    const { refusal } = await this.templateFor(httpRequest, id, 'see');
    if (refusal) return refusal;
    return ok(await this.templateFiles.list(id));
  }

  @Tool({
    name: 'read_template_file',
    topic: ToolTopics.Templates,
    effect: 'read',
    title: 'Read a template file',
    template: 'Show «path» of the template «name»',
    description:
      'Read a single template file by relative path (e.g. ".agent/SOUL.md", ' +
      '".paddock/config.json"). Files larger than 256 KiB are rejected.',
    parameters: z.object({
      id: z.string(),
      path: z
        .string()
        .describe('Relative path inside the template, no leading "/"'),
    }),
  })
  async readTemplateFile(
    { id, path }: { id: string; path: string },
    _context: unknown,
    httpRequest: Request & { user?: IAuthTokenPayload },
  ) {
    requireOperator(httpRequest);
    const { refusal } = await this.templateFor(httpRequest, id, 'see');
    if (refusal) return refusal;
    return ok(await this.templateFiles.read(id, path));
  }

  @Tool({
    name: 'write_template_file',
    topic: ToolTopics.Templates,
    effect: 'write',
    title: 'Write a template file',
    template: 'Write «path» in the template «name» with: «content»',
    description:
      'Write or replace a template file. Only `.md` and `.json` are accepted. ' +
      'Use this to add files like ".agent/SOUL.md" or ".paddock/config.json" ' +
      'that every new agent created from this template will inherit. ' +
      BUILT_FROM_NOTE,
    parameters: z.object({
      id: z.string(),
      path: z.string(),
      content: z.string(),
    }),
  })
  async writeTemplateFile(
    {
      id,
      path,
      content,
    }: {
      id: string;
      path: string;
      content: string;
    },
    _context: unknown,
    httpRequest: Request & { user?: IAuthTokenPayload },
  ) {
    requireOperator(httpRequest);
    const { template, refusal } = await this.templateFor(
      httpRequest,
      id,
      'manage',
    );
    if (refusal) return refusal;
    // A template's files are copied over its agents' own at every restart:
    // the assistant's SOUL.md is whatever its template holds (CLEAN-271).
    const builtFrom = builtFromRefusal(
      httpRequest,
      'template',
      id,
      template.name,
    );
    if (builtFrom) return builtFrom;
    await this.templateFiles.save(id, path, content);
    await this.templates.touch(id);
    return ok({ ok: true, templateId: id, path });
  }

  // ─── LLM credentials ─────────────────────────────────────────────────

  @Tool({
    name: 'list_llms',
    topic: ToolTopics.Llm,
    effect: 'read',
    title: 'List LLM credentials',
    template: 'List the LLM credentials',
    description:
      'List configured LLM credentials (provider, model, status). Keys are never returned.',
    parameters: z.object({}),
  })
  async listLlms(
    _args: Record<string, never>,
    _context: unknown,
    httpRequest: Request & { user?: IAuthTokenPayload },
  ) {
    requireOperator(httpRequest);
    return ok(
      (await this.llms.findAll()).map((row) => stripSecrets(llmAsRead(row))),
    );
  }

  // ─── Skills ──────────────────────────────────────────────────────────

  @Tool({
    name: 'list_skills',
    topic: ToolTopics.Skills,
    effect: 'read',
    title: 'List skills',
    template: 'List all skills',
    description:
      'List skills available in the Ranch. Skills are bundles of instructions + helper files attached to templates.',
    parameters: z.object({}),
  })
  async listSkills(
    _args: Record<string, never>,
    _context: unknown,
    httpRequest: Request & { user?: IAuthTokenPayload },
  ) {
    requireOperator(httpRequest);
    return ok(await this.skills.findAll());
  }

  @Tool({
    name: 'update_skill',
    topic: ToolTopics.Skills,
    effect: 'write',
    title: 'Update a skill',
    template: 'Change the skill «name»: «what to change»',
    description:
      'Edit a skill in place. Pass only the fields you want to change. ' +
      'Skills are baked into agent pods at deploy time — after editing, ' +
      'call `redeploy_skill_agents` so running agents pick up the new body. ' +
      BUILT_FROM_NOTE,
    parameters: z.object({
      id: z.string(),
      title: z.string().optional(),
      description: z.string().optional(),
      body: z
        .string()
        .optional()
        .describe('Full SKILL.md markdown body — replaces existing content.'),
      group: z
        .enum(SKILL_GROUPS)
        .nullable()
        .optional()
        .describe(
          'Library group on the admin Skills page (api, routing, spec-lookup, answer-format, runtime); null clears it.',
        ),
    }),
  })
  async updateSkill(
    {
      id,
      ...patch
    }: {
      id: string;
      title?: string;
      description?: string;
      body?: string;
      group?: SkillGroup | null;
    },
    _context: unknown,
    httpRequest: Request & { user?: IAuthTokenPayload },
  ) {
    requireOperator(httpRequest);
    const skill = await this.skills.findById(id);
    if (!skill) return ok({ error: `Skill ${id} not found` });
    const builtFrom = builtFromRefusal(httpRequest, 'skill', id, skill.name);
    if (builtFrom) return builtFrom;
    const updated = await this.skills.update(id, patch);
    return ok(updated);
  }

  @Tool({
    name: 'list_skill_agents',
    topic: ToolTopics.Skills,
    effect: 'read',
    title: 'Which agents use a skill',
    template: 'Which agents use the skill «name»?',
    description:
      'List agents currently using this skill (via their template), under ' +
      '`agents`. Use this before `redeploy_skill_agents` to preview what ' +
      'will be restarted. ' +
      ACCESS_SCOPE_NOTE,
    parameters: z.object({
      skillId: z.string(),
    }),
  })
  async listSkillAgents(
    { skillId }: { skillId: string },
    _context: unknown,
    httpRequest: Request & { user?: IAuthTokenPayload },
  ) {
    requireOperator(httpRequest);
    // Only the agents the caller reaches (CLEAN-231): the list names them.
    const reach = await this.access.reachableIds(callerParty(httpRequest));
    return ok({
      agents: reach.filter(
        await this.skills.findDependentAgents(skillId),
        (a) => a.id,
      ),
      ...accessScope(reach),
    });
  }

  @Tool({
    name: 'redeploy_skill_agents',
    topic: ToolTopics.Skills,
    effect: 'write',
    title: 'Redeploy agents of a skill',
    template: 'Redeploy every agent that uses the skill «name»',
    destructive: true,
    description:
      'Restart every agent whose template includes this skill so it picks up ' +
      "the edited SKILL.md. Each agent's workflow is cancelled and resubmitted " +
      '(template files + skills resynced from DB). Sequential with concurrency 3 ' +
      'to avoid slamming the cluster. Returns aggregate counts and per-agent errors. ' +
      'An agent the person may not manage is left running and only counted (`skipped`). ' +
      CONFIRM_SENTENCE,
    parameters: z.object({
      skillId: z.string(),
      confirm: z
        .boolean()
        .describe('Set true only after the person confirmed in the chat.'),
    }),
  })
  async redeploySkillAgents(
    args: { skillId: string; confirm?: boolean },
    _context: unknown,
    httpRequest: Request & { user?: IAuthTokenPayload },
  ) {
    requireOperator(httpRequest);
    const { skillId } = args;
    const skill = await this.skills.findById(skillId);
    if (!skill) return ok({ error: `Skill ${skillId} not found` });

    const using = await this.skills.findDependentAgents(skillId);
    // Restarting an agent is managing it (CLEAN-232): an Admin redeploying a
    // skill must not restart the Ranch admin agent along with it. What was
    // left out is counted, never named.
    const caller = manageCaller(httpRequest);
    const manageable = await Promise.all(
      using.map((dep) => this.permission.manageable(caller, dep.id)),
    );
    const dependents = using.filter((_, i) => manageable[i] !== null);
    const skipped = using.length - dependents.length;
    if (dependents.length === 0) {
      return ok({
        skillId,
        total: 0,
        restarted: 0,
        failed: 0,
        skipped,
        errors: [],
      });
    }
    const refusal = confirmed(
      args,
      `restart ${dependents.length} agent(s) that use the skill «${skill.title ?? skillId}»`,
    );
    if (refusal) return refusal;

    const CONCURRENCY = 3;
    const errors: { agentId: string; error: string }[] = [];
    let index = 0;
    let restarted = 0;
    let failed = 0;

    const worker = async (): Promise<void> => {
      while (index < dependents.length) {
        const dep = dependents[index++];
        try {
          await this.agentDeploy.restartAgent(dep.id);
          restarted += 1;
        } catch (err) {
          failed += 1;
          errors.push({ agentId: dep.id, error: (err as Error).message });
          this.logger.warn(
            `redeploy_skill_agents ${skillId}: agent ${dep.id} failed — ${(err as Error).message}`,
          );
        }
      }
    };

    const workers = Math.min(CONCURRENCY, dependents.length);
    await Promise.all(Array.from({ length: workers }, () => worker()));

    return ok({
      skillId,
      total: dependents.length,
      restarted,
      failed,
      skipped,
      errors,
    });
  }

  // ─── Files (per-agent) ───────────────────────────────────────────────
  // `list_agent_files`, `read_agent_file` and `write_agent_file` moved to
  // `agent/file/file.tool.ts` (CLEAN-112): reads use the same slices as the
  // console and writes go through a proposal the person approves first.

  // ─── Usage ───────────────────────────────────────────────────────────

  @Tool({
    name: 'agent_usage',
    topic: ToolTopics.ChatsUsage,
    effect: 'read',
    title: 'Usage of an agent',
    template: 'How much did the agent «name» cost in the last «30» days?',
    description:
      'Recent token usage records for an agent (default 30 days). The ' +
      'usage of the Ranch assistant is the Owner’s to read: for anybody ' +
      'else the answer says so, with `reason: "owner_only"`.',
    parameters: z.object({
      agentId: z.string(),
      days: z
        .number()
        .int()
        .positive()
        .optional()
        .describe('How many days back to fetch (default: 30).'),
    }),
  })
  async agentUsage(
    { agentId, days }: { agentId: string; days?: number },
    _context: unknown,
    httpRequest: Request & { user?: IAuthTokenPayload },
  ) {
    requireOperator(httpRequest);
    // Reached, and not the assistant for anybody but the Owner: what it
    // spent is a record about everybody's use of it (CLEAN-268). The refusal
    // says so to a person who has the assistant; an agent out of reach and
    // an id that names nothing stay not found.
    const records = (
      await this.access.reachableIds(callerParty(httpRequest))
    ).forRecords();
    if (!(await this.agents.findById(agentId)) || !records.has(agentId)) {
      return agentNotFound(httpRequest, agentId, 'records');
    }
    return ok(await this.usage.findRecentForAgent(agentId, days ?? 30));
  }

  // ─── Settings ────────────────────────────────────────────────────────

  @Tool({
    name: 'list_settings',
    topic: ToolTopics.Settings,
    effect: 'read',
    title: 'List settings',
    template: 'Show the settings in «group»',
    // The catalogue rides in the description so tools/list already tells the
    // model which keys exist — a setting is a free-form row, and a guessed
    // key would be saved as a row nothing reads (CLEAN-109).
    description:
      'List all platform settings, optionally filtered by group (e.g. integrations, agent_defaults, auth).' +
      '\n\n' +
      describeSettingCatalog(),
    parameters: z.object({
      group: z.string().optional(),
    }),
  })
  async listSettings(
    { group }: { group?: string },
    _context: unknown,
    httpRequest: Request & { user?: IAuthTokenPayload },
  ) {
    requireOperator(httpRequest);
    // Live, through the assistant or not: a person reading settings is not
    // work for the assistant, and is shown what the installation runs on.
    // A secret, or a key the catalogue does not know, says only whether it
    // is set, to anybody (CLEAN-275).
    const rows = await readingSettingsAsShown(() =>
      group ? this.settings.findByGroup(group) : this.settings.findAll(),
    );
    return ok(rows.map(settingAsRead));
  }

  @Tool({
    name: 'upsert_setting',
    topic: ToolTopics.Settings,
    effect: 'write',
    title: 'Set a setting',
    template: 'Set «group».«name» to «value»',
    description:
      'Create or replace a setting by group/name. Use valueType="string" for plain strings, "json" for everything else. ' +
      'Unknown keys are accepted, as in the console, but nothing reads them — prefer a key from the list below.' +
      '\n\n' +
      describeSettingCatalog(),
    parameters: z.object({
      group: z.string(),
      name: z.string(),
      value: z
        .unknown()
        .describe(
          'Setting value — string for valueType=string, any JSON otherwise.',
        ),
      valueType: z.enum(['string', 'json']).optional().default('string'),
    }),
  })
  async upsertSetting(
    {
      group,
      name,
      value,
      valueType,
    }: {
      group: string;
      name: string;
      value: unknown;
      valueType?: 'string' | 'json';
    },
    _context: unknown,
    httpRequest: Request & { user?: IAuthTokenPayload },
  ) {
    requireOperator(httpRequest);
    // The settings of `ownerOnlySettings.ts` are the Owner's: what the
    // assistant is built from (CLEAN-271), the registration switch and the
    // keys that name where stored secrets are sent (RANCH-79).
    const ownerOnly = ownerOnlySettingRefusal(group, name);
    if (ownerOnly && !callerIsOwner(httpRequest)) {
      return ok({ error: ownerOnly, reason: OWNER_ONLY_REASON });
    }
    // When it is not the Owner who writes, the Ranch assistant keeps the
    // value this setting had until the Owner applies the change (CLEAN-271).
    // A value the key does not take (the internal host list is a list of
    // hosts) is said in its own words, and nothing is stored (RANCH-79).
    const valueRefusal = settingValueRefusal(group, name, {
      value,
      valueType: valueType ?? 'string',
    });
    if (valueRefusal) {
      return ok({ error: valueRefusal, reason: SETTING_VALUE_REFUSED_REASON });
    }
    const saved = (await writeSettingBy(
      this.settings,
      group,
      name,
      { value, valueType: valueType ?? 'string' },
      {
        userId: callerPerson(httpRequest)?.userId ?? null,
        owner: callerIsOwner(httpRequest),
      },
    ))!;
    // The answer is the row as a read shows it: a secret is not echoed.
    if (findSettingDefinition(group, name)) return ok(settingAsRead(saved));
    // Saved anyway (the console allows any key), but say what it probably
    // should have been, so a typo does not silently become a dead row.
    const near = nearestSettingDefinition(group, name);
    return ok({
      ...settingAsRead(saved),
      ...(near && { nearestKey: `${near.group}.${near.name}` }),
      hint: near
        ? `«${group}.${name}» is not a key the platform reads — did you mean «${near.group}.${near.name}» (${near.description})?`
        : `«${group}.${name}» is not a key the platform reads; it is saved but nothing uses it.`,
    });
  }
}

/**
 * A promotion refused for its fingerprint, as a tool answers it: the
 * sentence, the code, and the list as it is now (RANCH-79). The tools that
 * call this are the Owner's. Anything else is thrown on.
 */
function buildRefusal(e: unknown) {
  if (!(e instanceof AssistantBuildRefusal)) throw e;
  return ok({
    error: (e.getResponse() as { message: string }).message,
    code: e.code,
    builtFrom: e.builtFrom,
  });
}
