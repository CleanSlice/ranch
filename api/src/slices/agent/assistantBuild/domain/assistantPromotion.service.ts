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
import { ANSWER_RULE_PATH } from '#/agent/agent/domain/answerRule';
import { IAgentChannelGateway } from '#/agent/agentChannel/domain';
import { IPeerGateway } from '#/agent/peer/domain/peer.gateway';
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

/** How many storage reads are in flight while the stamps are asked. */
const HEADS_AT_ONCE = 24;

/** What `describeParts` answers: the list, and the part of its fingerprint
 *  that exists before the agent does. */
interface IDescribed {
  list: IAgentBuiltFrom;
  ingredients: string;
}

/** Where an agent's channel configuration is stored, new layout and old. */
const CHANNEL_FILES = ['data/channels/telegram.json', 'data/channels.json'];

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
    resources: IAgentData['resources'] | null;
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
  resources: agent.resources ?? null,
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
  resources: input.resources ?? null,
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
    return this.enact(
      candidate,
      (now) => now.list.fingerprint === shown.fingerprint,
    );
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
    // What the Owner said yes to: the ingredients of the list they were
    // shown. Kept as it was accepted, and never replaced by one computed
    // afterwards. The setup shows no list and accepts none.
    let accepted: string | null = null;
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
      const draft = await this.describeParts(draftOf(input));
      assertSeen(acceptance.fingerprint, draft.list, 'create');
      accepted = draft.ingredients;
    }
    // The row, its files and its skills; no flag and no pod yet.
    const created = await this.lookup(AgentDeployService).createAgent(input, {
      asAssistant: true,
    });
    if (!created) {
      throw new Error('The agent was created and could not be read');
    }
    try {
      // Held to the acceptance twice: now that the agent exists, and once
      // more inside `enact`, after the flag. Its own storage is new and
      // holds what its template seeded, which the ingredients cover.
      const made = await this.describeParts(subjectOf(created));
      const held = accepted ?? made.ingredients;
      if (made.ingredients !== held) {
        throw new AssistantBuildRefusal(
          ASSISTANT_BUILD_CHANGED_CODE,
          made.list,
          'create',
        );
      }
      return await this.enact(created, (now) => now.ingredients === held);
    } catch (err) {
      // `enact` has put the flag back by now. The agent this call made is
      // removed, row and files: the refusal says nothing was created, and a
      // leftover would be an agent nobody asked for, made again on a retry.
      await this.discard(created.id);
      if (
        err instanceof AssistantBuildRefusal &&
        err.code === ASSISTANT_BUILD_CHANGED_CODE
      ) {
        // The list to look at again is the one of the agent to be created.
        throw new AssistantBuildRefusal(
          ASSISTANT_BUILD_CHANGED_CODE,
          await this.describe(draftOf(input)),
          'create',
        );
      }
      throw err;
    }
  }

  /** Removes an agent this service created a moment ago and did not start. */
  private async discard(agentId: string): Promise<void> {
    await this.agents.delete(agentId);
    try {
      await this.lookup(IFileGateway).wipe(agentId);
    } catch (err) {
      this.logger.warn(
        `Files of the discarded agent ${agentId} were not removed: ${(err as Error).message}`,
      );
    }
  }

  /**
   * The flag, the ingredients becoming the Owner's, the redeploy: in that
   * order. `asAccepted` says whether a build read now is the one the Owner
   * said yes to; it compares with what was accepted, never with a later read.
   */
  private async enact(
    candidate: IAgentData,
    asAccepted: (now: IDescribed) => boolean,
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
      const now = await this.describeParts({
        ...subjectOf(row),
        isAdmin: false,
      });
      if (!asAccepted(now)) {
        throw new AssistantBuildRefusal(ASSISTANT_BUILD_CHANGED_CODE, now.list);
      }
      // A choice of who it answers that still waits would be applied by the
      // restart below, and the list the Owner accepted cannot show it.
      await this.lookup(IFileGateway).delete(candidate.id, ANSWER_RULE_PATH);
    } catch (err) {
      // Back where it was, with the moment that row had: its pod is running
      // on a token issued since then, and must not lose its standing.
      if (other) {
        await this.agents.setAdmin(other.id, true, other.adminSince ?? null);
      } else await this.agents.setAdmin(candidate.id, false);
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
          'start. Until it is restarted its pod is not the assistant: it ' +
          'runs on the files it had before and has an ordinary agent’s ' +
          'tools. Restart it.',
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
    return (await this.describeParts(subject)).list;
  }

  private async describeParts(subject: Subject): Promise<IDescribed> {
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
      : {
          kept: [],
          written: [],
          state: [],
          secrets: [],
          channels: [],
          channelFiles: [],
          peers: [],
        };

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

    // Everything a change to which makes this another build, in two parts.
    // No secret is in either, not even hashed: a credential is "stored or
    // not", a secret is its name. So a credential or a secret replaced by
    // another of the same name gives the same fingerprint.
    //
    // The first part is what the agent is made from and shares with others:
    // it exists before the agent does, so it is what an acceptance given
    // for an agent about to be created is held to once the agent is there.
    const ingredients = sha256(
      JSON.stringify({
        version: 1,
        agent: {
          templateId: subject.templateId,
          llmCredentialId: subject.llmCredentialId ?? null,
          knowledgeIds: subject.knowledgeIds,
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
              // Not lines of the list: what its pods are allowed and given.
              manifest: sha256(JSON.stringify(template.manifestJson ?? null)),
              llmCredentialId: template.llmCredentialId ?? null,
              defaultResources: template.defaultResources ?? null,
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
      }),
    );
    // The second is the agent's own: its row and what it holds in storage.
    const fingerprint = sha256(
      JSON.stringify({
        version: 1,
        ingredients,
        agent: {
          name: subject.name,
          config: subject.config,
          isPublic: subject.isPublic,
          allowedOrigins: subject.allowedOrigins,
          resources: subject.resources,
        },
        // Not lines of the list either: the channel files whole (the groups
        // a bot answers in live there), and the agents it is connected to.
        channelFiles: stored.channelFiles,
        peers: stored.peers,
        secrets: stored.secrets,
        channels: stored.channels.map((channel) => [
          channel.type,
          channel.config.botName ?? null,
          channel.config.adminIds ?? null,
        ]),
        kept: stored.kept.map((file) => [file.path, file.etag]),
        written: stored.written.map((file) => [file.path, file.etag]),
      }),
    );

    const list: IAgentBuiltFrom = {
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
        written: stored.written
          .slice(0, KEPT_FILES_SHOWN)
          .map(({ path, size }) => ({ path, size })),
        writtenTotal: stored.written.length,
        state: stored.state,
      },
    };
    return { list, ingredients };
  }

  /** What the agent holds in storage: its files, secret names, channels. */
  private async storedFor(agentId: string, templatePaths: ReadonlySet<string>) {
    const [entries, secrets, channels, peers] = await Promise.all([
      this.part('its files', () =>
        this.lookup(IFileGateway).listWithEtags(agentId),
      ),
      this.part('the names of its secrets', () =>
        this.lookup(ISecretGateway).list(agentId),
      ),
      this.part('its channels', () =>
        this.lookup(IAgentChannelGateway).getForAgent(agentId),
      ),
      this.part('the agents it is connected to', () =>
        this.lookup(IPeerGateway).listByAgent(agentId),
      ),
    ]);
    const owned = workspaceOwnership(
      // A secret store is described by the names below, never as a file.
      entries.filter((entry) => !isSecretStorePath(entry.path)),
      templatePaths,
    );
    // In the folders the runtime writes to, a file somebody wrote through
    // Ranch (the console, a tool, an import) carries Ranch's stamp and the
    // pod's own writes carry none. The stamped ones are instructions and
    // material somebody chose for the agent, so they are listed and held to;
    // the pod's are not, or an agent at work would fail every promotion. A
    // stamped file the pod rewrites loses the stamp and leaves this list,
    // which is one more refusal that says to look again, and then it is gone.
    // No stamp is not proof the pod wrote a file: an agent seeded before
    // templates stopped seeding these folders holds unstamped copies, so a
    // path its template also has is listed whatever its stamp says.
    // shortcut: one HEAD per file there; batch by prefix listing with
    // metadata if an agent with tens of thousands of files makes this slow.
    const files = this.lookup(IFileGateway);
    const written: typeof owned.stateFiles = [];
    for (let i = 0; i < owned.stateFiles.length; i += HEADS_AT_ONCE) {
      const batch = owned.stateFiles.slice(i, i + HEADS_AT_ONCE);
      const stamped = await this.part('who wrote its files', () =>
        Promise.all(
          batch.map((file) => files.wasWrittenByRanch(agentId, file.path)),
        ),
      );
      written.push(
        ...batch.filter(
          (file, index) => stamped[index] || templatePaths.has(file.path),
        ),
      );
    }
    return {
      kept: owned.kept,
      state: owned.state,
      written,
      // By etag, never by content: the file holds the bot's token. The live
      // status file beside them is the runtime's and changes as it works.
      channelFiles: entries
        .filter((entry) => CHANNEL_FILES.includes(entry.path))
        .map((entry) => [entry.path, entry.etag])
        .sort(),
      peers: peers
        .map((peer) => [
          peer.id,
          peer.peerAgentId,
          peer.origin,
          peer.cardUrl,
          peer.openToVisitors,
          peer.ownerUserId,
        ])
        .sort(),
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
