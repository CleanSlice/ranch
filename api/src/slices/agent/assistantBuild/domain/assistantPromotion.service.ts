import { createHash } from 'crypto';
import {
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
  type Type,
} from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { IAgentGateway } from '#/agent/agent/domain/agent.gateway';
import type {
  IAgentData,
  ICreateAgentData,
} from '#/agent/agent/domain/agent.types';
import { AgentDeployService } from '#/agent/agent/domain/agentDeploy.service';
import { IAgentChannelGateway } from '#/agent/agentChannel/domain';
import { IFileGateway } from '#/agent/file/domain/file.gateway';
import { isSecretStorePath } from '#/agent/file/domain/secretStorePaths';
import { workspaceOwnership } from '#/agent/file/domain/workspaceOwnership';
import { ISecretGateway } from '#/agent/secret/domain/secret.gateway';
import { ITemplateGateway } from '#/agent/template/domain';
import { ITemplateFileGateway } from '#/agent/templateFile/domain';
import { ILlmGateway } from '#/llm/domain';
import { IMcpServerGateway } from '#/mcpServer/domain/mcpServer.gateway';
import { RANCHER_TEMPLATE_ID } from '#/rancher/domain/rancher.types';
import { IKnowledgeGateway } from '#/reins/knowledge/domain/knowledge.gateway';
import { ISkillGateway } from '#/skill/domain';
import type { IAgentBuiltFrom, IAssistantChange } from './agentBuiltFrom.types';
import {
  AssistantBuildService,
  type IBuildSubject,
} from './assistantBuild.service';

/** A promotion that carried no fingerprint: the list was never read. */
export const ASSISTANT_BUILD_UNSEEN_CODE = 'ASSISTANT_BUILD_UNSEEN';
/** A promotion whose fingerprint is not the one of the build today. */
export const ASSISTANT_BUILD_CHANGED_CODE = 'ASSISTANT_BUILD_CHANGED';

export type AssistantBuildRefusalCodes =
  | typeof ASSISTANT_BUILD_UNSEEN_CODE
  | typeof ASSISTANT_BUILD_CHANGED_CODE;

/** How many kept files a list names; the count says how many there are. */
export const KEPT_FILES_SHOWN = 100;

const NOTHING: Record<'promote' | 'create', string> = {
  promote: 'Nothing was changed.',
  create: 'Nothing was created.',
};

/** The sentence of a refusal, for the route and for the tool alike. */
export function assistantBuildRefusalText(
  code: AssistantBuildRefusalCodes,
  action: 'promote' | 'create' = 'promote',
): string {
  return code === ASSISTANT_BUILD_UNSEEN_CODE
    ? 'The Ranch assistant acts with the standing of the Owner, so the ' +
        'Owner is shown what an agent is built from before it becomes one. ' +
        'Read the list, then send the fingerprint it carries. ' +
        NOTHING[action]
    : 'What this agent is built from changed since you looked. Read the ' +
        'list again and send the fingerprint it shows now. ' +
        NOTHING[action];
}

/**
 * The 409 a promotion answers when it did not carry the fingerprint of the
 * build as it is now. It carries the list as it is now, so the caller looks
 * again without a second request. The routes that throw it are the Owner's:
 * the list tells nobody anything they could not read.
 */
export class AssistantBuildRefusal extends ConflictException {
  constructor(
    readonly code: AssistantBuildRefusalCodes,
    readonly builtFrom: IAgentBuiltFrom,
    action: 'promote' | 'create' = 'promote',
  ) {
    super({
      statusCode: 409,
      error: 'Conflict',
      code,
      message: assistantBuildRefusalText(code, action),
      builtFrom,
    });
  }
}

/** The agent, or the agent about to be created, a build is described for. */
type Subject = IBuildSubject &
  Pick<IAgentData, 'name' | 'config' | 'isPublic' | 'allowedOrigins'> & {
    id: string | null;
    isAdmin: boolean;
  };

const subjectOf = (agent: IAgentData): Subject => ({
  id: agent.id,
  name: agent.name,
  isAdmin: agent.isAdmin,
  templateId: agent.templateId,
  llmCredentialId: agent.llmCredentialId,
  knowledgeIds: agent.knowledgeIds,
  config: agent.config,
  isPublic: agent.isPublic,
  allowedOrigins: agent.allowedOrigins,
});

const draftOf = (input: ICreateAgentData): Subject => ({
  id: null,
  name: input.name,
  isAdmin: false,
  templateId: input.templateId,
  llmCredentialId: input.llmCredentialId ?? null,
  knowledgeIds: input.knowledgeIds ?? [],
  config: input.config ?? {},
  isPublic: input.isPublic ?? false,
  allowedOrigins: input.allowedOrigins ?? [],
});

const sha256 = (text: string) =>
  createHash('sha256').update(text).digest('hex');

/**
 * Which agent is the Ranch assistant, and what the Owner accepts when they
 * say so (RANCH-79).
 *
 * The assistant acts with the Owner's standing, and it is assembled from
 * things an Admin may have written while the agent was an ordinary one: its
 * template and that template's files, skills and tool servers, its model
 * credential, its knowledge bases, the files it keeps, its secrets and its
 * channels. Promotion used to be a flag and a deploy, from the console, and
 * a flag alone from the tool: the Owner was shown none of it, and the two
 * doors left different states.
 *
 * So there is one way in, for the routes and for the tools:
 *
 *  - `builtFrom` answers what an agent is built from, with a fingerprint of
 *    it. The fingerprint covers more than the list names (the contents of
 *    the skills, every file of the template, every file the agent keeps);
 *  - `promote` takes that fingerprint and refuses when it is missing or is
 *    not the one of the build today, with the list as it is now;
 *  - then, in this order: the flag; from that write on the ingredients are
 *    the Owner's alone to change (`AssistantBuildService`, the manage rule),
 *    so the build is read once more and the flag goes back if it is not the
 *    one accepted; then the previous assistant is restarted as an ordinary
 *    agent and the new one through the full restart path, so that what runs
 *    is what was shown.
 *
 * What a restart leaves behind when it does not start: the flag stays, and
 * the answer carries a `notice` that says so. The agent is the assistant by
 * its row from that moment (its standing at the tools is read from the row,
 * not from its token), on the pod it had; restarting it is the repair, and
 * it is the same restart this method would have made.
 *
 * Nothing is stored about an acceptance, and nothing is asked of an agent
 * that is the assistant already: one promoted before this rule stays it.
 *
 * This service lives in a global module that the agent module imports back,
 * so its constructor takes only what that module resolves already; the
 * stores it reads for the list are looked up when the list is asked for.
 */
@Injectable()
export class AssistantPromotionService {
  private readonly logger = new Logger(AssistantPromotionService.name);

  constructor(
    private readonly agents: IAgentGateway,
    private readonly templates: ITemplateGateway,
    private readonly build: AssistantBuildService,
    private readonly moduleRef: ModuleRef,
  ) {}

  // ── reading ──

  /** What `agentId` is built from. 404 when there is no such agent. */
  async builtFrom(agentId: string): Promise<IAgentBuiltFrom> {
    const agent = await this.agents.findById(agentId);
    if (!agent) throw new NotFoundException('Agent not found');
    return this.describe(subjectOf(agent));
  }

  // ── changing ──

  /**
   * Makes `agentId` the Ranch assistant. `fingerprint` is the one of the
   * list the Owner was shown. An agent that is the assistant already is
   * answered as it is: there is nothing to accept and nothing to restart.
   */
  async promote(
    agentId: string,
    fingerprint: string | null | undefined,
  ): Promise<IAssistantChange> {
    const candidate = await this.agents.findById(agentId);
    if (!candidate) throw new NotFoundException('Agent not found');
    if (candidate.isAdmin) {
      return { agent: candidate, previousId: null, notice: null };
    }
    const shown = await this.describe(subjectOf(candidate));
    assertSeen(fingerprint, shown, 'promote');
    return this.enact(candidate, shown.fingerprint);
  }

  /**
   * Makes the assistant an ordinary agent again and restarts it as one. The
   * installation has no assistant afterwards. Nothing to accept: it takes
   * standing away.
   */
  async demote(agentId: string): Promise<IAssistantChange> {
    const agent = await this.agents.findById(agentId);
    if (!agent) throw new NotFoundException('Agent not found');
    if (!agent.isAdmin) return { agent, previousId: null, notice: null };
    await this.agents.setAdmin(agentId, false);
    const restarted = await this.restart(agentId);
    const after = (await this.agents.findById(agentId)) ?? agent;
    return {
      agent: after,
      previousId: null,
      notice:
        restarted && after.status !== 'failed'
          ? null
          : `«${after.name}» is an ordinary agent now, but its restart did ` +
            'not start. Restart it: the pod it has was started as the ' +
            'assistant, and opens nothing more than an ordinary agent does.',
    };
  }

  /**
   * Creates an agent as the assistant: the same acceptance and the same
   * steps, on an agent that does not exist yet. The fingerprint is the one
   * of what an agent made from this template, this credential and these
   * knowledge bases would be built from; the refusal carries that list.
   *
   * `setup` is the first-run path, which shows no list: it is taken only
   * for the built-in template, which is the Owner's before any assistant
   * exists, and only while there is no assistant.
   */
  async createAsAssistant(
    input: ICreateAgentData,
    acceptance: { fingerprint: string | null | undefined } | { setup: true },
  ): Promise<IAssistantChange> {
    if ('setup' in acceptance) {
      if (
        input.templateId !== RANCHER_TEMPLATE_ID ||
        (await this.agents.findAdmin())
      ) {
        throw new Error(
          'The setup path creates the first assistant from the built-in template only',
        );
      }
    } else {
      const draft = await this.describe(draftOf(input));
      assertSeen(acceptance.fingerprint, draft, 'create');
    }
    // The row, its files and its skills; no flag and no pod yet.
    const created = await this.lookup(AgentDeployService).createAgent(input, {
      asAssistant: true,
    });
    if (!created)
      throw new Error('The agent was created and could not be read');
    // Accepted a moment ago as a draft, or by the setup: what `enact` holds
    // the build to is what was just made from it.
    const made = await this.describe(subjectOf(created));
    return this.enact(created, made.fingerprint);
  }

  /**
   * The flag, the ingredients becoming the Owner's, the redeploy: in that
   * order. `accepted` is the fingerprint the Owner sent, already found equal
   * to the build a moment ago.
   */
  private async enact(
    candidate: IAgentData,
    accepted: string,
  ): Promise<IAssistantChange> {
    const previous = await this.agents.findAdmin();
    const other = previous && previous.id !== candidate.id ? previous : null;

    // 1. The flag, which takes it off any other agent in the same write.
    await this.agents.setAdmin(candidate.id, true);

    // 2. From that write on nobody but the Owner changes what this agent is
    //    built from, so the build read now is the one that will run. A write
    //    that landed between the look and the flag shows here, and the flag
    //    goes back to where it was.
    try {
      const row = await this.agents.findById(candidate.id);
      if (!row) throw new NotFoundException('Agent not found');
      const now = await this.describe({ ...subjectOf(row), isAdmin: false });
      if (now.fingerprint !== accepted) {
        throw new AssistantBuildRefusal(ASSISTANT_BUILD_CHANGED_CODE, now);
      }
    } catch (err) {
      if (other) await this.agents.setAdmin(other.id, true);
      else await this.agents.setAdmin(candidate.id, false);
      throw err;
    }

    // 3. The pods. The previous assistant first: its pod was started as the
    //    assistant. A restart that does not start is said, not thrown: the
    //    flag is set, and the other restart must still be tried.
    const failed: string[] = [];
    if (other && !(await this.restart(other.id))) failed.push(other.name);
    const restarted = await this.restart(candidate.id);
    const agent = (await this.agents.findById(candidate.id)) ?? candidate;
    const notices: string[] = [];
    if (!restarted || agent.status === 'failed') {
      notices.push(
        `«${agent.name}» is the Ranch assistant now, but its restart did not ` +
          'start. Restart it: until then it runs on the files it had before, ' +
          'not on what you were shown.',
      );
    }
    if (failed.length > 0) {
      notices.push(
        `«${failed[0]}» is an ordinary agent now, but its restart did not ` +
          'start. Restart it too.',
      );
    }
    return {
      agent,
      previousId: other?.id ?? null,
      notice: notices.length > 0 ? notices.join(' ') : null,
    };
  }

  /** The full restart path; false when it threw, which is logged. */
  private async restart(agentId: string): Promise<boolean> {
    try {
      await this.lookup(AgentDeployService).restartAgent(agentId);
      return true;
    } catch (err) {
      this.logger.warn(
        `Restart after a change of assistant failed for agent ${agentId}: ${(err as Error).message}`,
      );
      return false;
    }
  }

  // ── the list ──

  private async describe(subject: Subject): Promise<IAgentBuiltFrom> {
    // The same definition the Owner-only rule uses for the assistant, asked
    // of this agent: these are the rows that become the Owner's with it.
    const ids = await this.build.builtFromOf(subject);
    const template = await this.templates.findById(subject.templateId);
    const [templateFiles, skills, servers, model, knowledge] =
      await Promise.all([
        template
          ? this.part('the files of its template', () =>
              this.lookup(ITemplateFileGateway).list(template.id),
            )
          : [],
        ids.skill.length > 0
          ? this.part('its skills', () =>
              this.lookup(ISkillGateway).findByIds([...ids.skill]),
            )
          : [],
        this.part('its tool servers', () =>
          this.lookup(IMcpServerGateway).findByIds([...ids.mcpServer]),
        ),
        ids.llmCredential.length > 0
          ? this.part('its model credential', () =>
              this.lookup(ILlmGateway).findById(ids.llmCredential[0]),
            )
          : null,
        ids.knowledge.length > 0
          ? this.part('its knowledge bases', () =>
              this.lookup(IKnowledgeGateway).findExistingByIds([
                ...ids.knowledge,
              ]),
            )
          : [],
      ]);
    const stored = subject.id
      ? await this.storedFor(
          subject.id,
          new Set(templateFiles.map((file) => file.path)),
        )
      : { kept: [], state: [], secrets: [], channels: [] };

    const byId = <T extends { id: string }>(rows: readonly T[]) =>
      [...rows].sort((a, b) => a.id.localeCompare(b.id));
    const shownServers = byId(servers).map((server) => ({
      id: server.id,
      name: server.name,
      url: server.url,
      transport: server.transport,
      authType: server.authType,
      hasCredential:
        typeof server.authValue === 'string' && server.authValue !== '',
      enabled: server.enabled,
      builtIn: server.builtIn,
    }));
    const shownKnowledge = byId(knowledge).map(({ id, name }) => ({
      id,
      name,
    }));
    const shownChannels = stored.channels.map((channel) => ({
      type: channel.type,
      name: channel.config.botName ?? null,
    }));

    // Everything a change to which makes this another build. No secret is in
    // it, not even hashed: a credential is "stored or not", a secret is its
    // name. So a credential or a secret replaced by another of the same name
    // gives the same fingerprint.
    const fingerprint = sha256(
      JSON.stringify({
        version: 1,
        agent: {
          name: subject.name,
          templateId: subject.templateId,
          llmCredentialId: subject.llmCredentialId ?? null,
          knowledgeIds: subject.knowledgeIds,
          config: subject.config,
          isPublic: subject.isPublic,
          allowedOrigins: subject.allowedOrigins,
        },
        template: template
          ? {
              id: template.id,
              name: template.name,
              image: template.image,
              version: template.version,
              defaultConfig: template.defaultConfig,
              toolAllowlist: template.toolAllowlist,
              skillIds: template.skillIds,
              mcpServerIds: template.mcpServerIds,
              defaultKnowledgeIds: template.defaultKnowledgeIds,
              files: [...templateFiles]
                .sort((a, b) => a.path.localeCompare(b.path))
                .map((file) => [
                  file.path,
                  file.size,
                  new Date(file.updatedAt).getTime(),
                ]),
            }
          : { id: subject.templateId, missing: true },
        skills: byId(skills).map((skill) => [
          skill.id,
          skill.name,
          sha256(JSON.stringify([skill.body, skill.files])),
        ]),
        toolServers: shownServers.map((server, index) => ({
          ...server,
          oauthClientId: byId(servers)[index].oauthClientId,
        })),
        model: model
          ? [
              model.id,
              model.provider,
              model.model,
              model.fallbackModel,
              model.label,
            ]
          : (ids.llmCredential[0] ?? null),
        knowledge: shownKnowledge,
        secrets: stored.secrets,
        channels: stored.channels.map((channel) => [
          channel.type,
          channel.config.botName ?? null,
          channel.config.adminIds ?? null,
        ]),
        kept: stored.kept.map((file) => [file.path, file.etag]),
      }),
    );

    return {
      agentId: subject.id,
      name: subject.name,
      isAssistant: subject.isAdmin,
      fingerprint,
      template: {
        id: subject.templateId,
        name: template?.name ?? null,
        image: template?.image ?? null,
        version: template?.version ?? null,
        files: templateFiles.length,
      },
      skills: byId(skills).map(({ id, name, title }) => ({ id, name, title })),
      toolServers: shownServers,
      model:
        ids.llmCredential.length > 0
          ? {
              id: ids.llmCredential[0],
              label: model?.label ?? null,
              provider: model?.provider ?? null,
              model: model?.model ?? null,
            }
          : null,
      knowledge: shownKnowledge,
      secrets: stored.secrets,
      channels: shownChannels,
      workspace: {
        kept: stored.kept
          .slice(0, KEPT_FILES_SHOWN)
          .map(({ path, size }) => ({ path, size })),
        keptTotal: stored.kept.length,
        state: stored.state,
      },
    };
  }

  /** What the agent holds in storage: its files, secret names, channels. */
  private async storedFor(agentId: string, templatePaths: ReadonlySet<string>) {
    const [entries, secrets, channels] = await Promise.all([
      this.part('its files', () =>
        this.lookup(IFileGateway).listWithEtags(agentId),
      ),
      this.part('the names of its secrets', () =>
        this.lookup(ISecretGateway).list(agentId),
      ),
      this.part('its channels', () =>
        this.lookup(IAgentChannelGateway).getForAgent(agentId),
      ),
    ]);
    const owned = workspaceOwnership(
      // A secret store is described by the names below, never as a file.
      entries.filter((entry) => !isSecretStorePath(entry.path)),
      templatePaths,
    );
    return {
      ...owned,
      secrets: secrets.secrets.map((secret) => secret.name).sort(),
      channels: [...channels].sort((a, b) => a.type.localeCompare(b.type)),
    };
  }

  /**
   * One part of the list. A part that cannot be read fails the whole read:
   * a list with a hole in it is not what the agent is built from, and
   * accepting it would be accepting what nobody saw.
   */
  private async part<T>(what: string, read: () => Promise<T>): Promise<T> {
    try {
      return await read();
    } catch (err) {
      this.logger.warn(
        `What an agent is built from could not be read (${what}): ${(err as Error).message}`,
      );
      throw new ServiceUnavailableException(
        `What this agent is built from could not be read (${what}), so ` +
          'nothing was changed. Try again.',
      );
    }
  }

  private lookup<T>(token: abstract new (...args: never[]) => T): T {
    return this.moduleRef.get(token as unknown as Type<T>, { strict: false });
  }
}

function assertSeen(
  fingerprint: string | null | undefined,
  current: IAgentBuiltFrom,
  action: 'promote' | 'create',
): void {
  if (typeof fingerprint !== 'string' || fingerprint === '') {
    throw new AssistantBuildRefusal(
      ASSISTANT_BUILD_UNSEEN_CODE,
      current,
      action,
    );
  }
  if (fingerprint !== current.fingerprint) {
    throw new AssistantBuildRefusal(
      ASSISTANT_BUILD_CHANGED_CODE,
      current,
      action,
    );
  }
}
