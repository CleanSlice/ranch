import {
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { IAgentGateway } from './agent.gateway';
import {
  IAgentData,
  ICreateAgentData,
  LaunchContextTypes,
} from './agent.types';
import { IFileGateway } from '#/agent/file/domain';
import { ITemplateGateway } from '#/agent/template/domain';
import { WorkflowService } from '#/workflow/domain/workflow.service';
import { AuthService } from '#/user/auth/domain';
import { ISkillGateway } from '#/skill/domain';
import { IPodGateway } from '#/agent/pod/domain';
import { DeployTracker } from './deployTracker';
import { RUNTIME_ACCESS_PATH, storeWithCreatorActive } from './creatorAccess';
import {
  ANSWER_RULE_PATH,
  type AnswerRuleChoiceTypes,
  chosenRule,
  storeWithRule,
} from './answerRule';
import { carriesOwnAgentGuard, OWN_AGENT_GUARD_SKILL } from './ownAgentGuard';
import { IUserGateway } from '#/user/user/domain/user.gateway';
import { captureBackgroundError } from '#/setup/sentry';
import { servingAssistant } from '#/setting/domain';
import { isReleasedBuild } from '#/setup/releasedBuild';

/**
 * How long a start that carries a rule of who the agent answers waits for
 * the old pod to go (RANCH-126): a pod's default 30 s to shut down, and a
 * margin. The person who asked for the start waits that much longer.
 */
const POD_GONE_WAIT_MS = 35_000;

/** A second between looks: each one lists the namespace's pods. */
const POD_GONE_POLL_MS = 1_000;

/**
 * Why a submit failed, in words a person can act on. Only a run from source
 * gets the command: there a refused connection means `ranch dev` was started
 * without its cluster or lost it (RANCH-113). A deployment keeps the generic
 * reason, see deploy().
 */
export function submitFailureReason(
  err: unknown,
  env: { RANCH_VERSION?: string | undefined },
): string {
  const code = (err as { cause?: { code?: string } } | null)?.cause?.code;
  return code === 'ECONNREFUSED' && !isReleasedBuild(env)
    ? 'Ranch cannot reach the local cluster, so agents cannot start. Restart `ranch dev`, without --no-k3d, then start the agent again.'
    : 'workflow submit failed';
}

@Injectable()
export class AgentDeployService {
  private readonly logger = new Logger(AgentDeployService.name);

  constructor(
    private readonly agentGateway: IAgentGateway,
    private readonly templateGateway: ITemplateGateway,
    private readonly workflowService: WorkflowService,
    private readonly authService: AuthService,
    private readonly fileGateway: IFileGateway,
    private readonly skillGateway: ISkillGateway,
    private readonly podGateway: IPodGateway,
    private readonly deployTracker: DeployTracker,
    // Who created an agent, for the limits of a User's own agent (RANCH-71).
    // Optional so a bench that builds the service by hand needs no user
    // store: without one, no agent gets the limits.
    @Optional() private readonly users?: IUserGateway,
  ) {}

  // Full restart sequence: pull latest template-owned files, cancel the
  // previous workflow, redeploy. Each step is best-effort — failures are
  // logged but don't abort the next step (the deploy must always run so a
  // partial earlier failure doesn't leave the agent stuck).
  //
  // The Ranch assistant is restarted on the settings the Owner approved,
  // not on the live ones (CLEAN-271): `servingAssistant` makes every
  // settings read below it (the template resync's bucket, the manifest's
  // addresses and keys, where the manifest is submitted) answer with the
  // approved value. For any other agent it is a plain call.
  async restartAgent(agentId: string): Promise<void> {
    const agent = await this.agentGateway.findById(agentId);
    if (!agent) return;
    return servingAssistant(agent.isAdmin, () =>
      this.restartServed(agentId, agent),
    );
  }

  private async restartServed(
    agentId: string,
    agent: IAgentData,
  ): Promise<void> {
    // Mark BEFORE cancel so the old pod's MODIFIED phase=Failed event (emitted
    // by Argo's cancellation) is recognised as stale by the reconciler.
    this.deployTracker.mark(agentId);

    try {
      const synced = await this.fileGateway.resyncFromTemplate(
        agentId,
        agent.templateId,
      );
      if (synced > 0) {
        this.logger.log(
          `Resynced ${synced} template file(s) into agent ${agentId}`,
        );
      }
    } catch (err) {
      this.logger.warn(
        `Template resync failed for agent ${agentId}: ${(err as Error).message}`,
      );
    }

    await this.syncSkillsFromTemplate(
      agentId,
      agent.templateId,
      agent.createdById,
    );

    await this.detachAndCancelWorkflow(agentId, agent.workflowId);

    await this.deploy(agentId);
  }

  // Full creation sequence, shared by the REST controller and the rancher
  // create_agent tool: DB row → template file seed (best-effort) → skills
  // sync → first deploy.
  //
  // `asAssistant` stops before the deploy: the agent is about to become the
  // Ranch assistant, and `AssistantPromotionService` sets the flag and starts
  // it (RANCH-79). The flag comes BEFORE the first pod, as it always did, so
  // the pod boots as the assistant on the first try and there is no "create
  // deploys an ordinary agent → promote cancels and redeploys" race, where
  // the cancel sometimes did not replace the running pod fast enough.
  async createAgent(
    input: ICreateAgentData,
    opts: { asAssistant?: boolean } = {},
  ): Promise<IAgentData | null> {
    const agent = await this.agentGateway.create(input);
    // An agent created AS the assistant is seeded where the assistant will
    // be deployed from: the approved settings, not the live ones.
    await servingAssistant(opts.asAssistant === true, async () => {
      try {
        const copied = await this.fileGateway.seedFromTemplate(
          agent.id,
          agent.templateId,
        );
        if (copied > 0) {
          this.logger.log(
            `Seeded ${copied} files into agent ${agent.id} from template ${agent.templateId}`,
          );
        }
      } catch (err) {
        this.logger.warn(
          `Template seed skipped for agent ${agent.id}: ${(err as Error).message}`,
        );
      }
      await this.syncSkillsFromTemplate(
        agent.id,
        agent.templateId,
        agent.createdById,
      );
    });
    if (opts.asAssistant === true) return this.agentGateway.findById(agent.id);
    await this.deploy(agent.id);
    return this.agentGateway.findById(agent.id);
  }

  // Detach the workflow id from the agent row BEFORE cancelling it. A
  // concurrent GET /agents/:id (syncStatus) polls the workflow referenced by
  // the DB row; without this ordering it can catch the just-cancelled
  // workflow in phase=Failed and write a spurious 'failed' between the
  // cancel and the follow-up deploy()'s 'deploying'. Best-effort — callers
  // always deploy() afterwards, which must run regardless.
  async detachAndCancelWorkflow(
    agentId: string,
    workflowId: string | null,
  ): Promise<void> {
    if (!workflowId) return;
    try {
      await this.agentGateway.setWorkflowId(agentId, null);
      await this.workflowService.cancelAgentWorkflow(workflowId);
    } catch (err) {
      this.logger.warn(
        `Cancel workflow failed for agent ${agentId}: ${(err as Error).message}`,
      );
    }
  }

  // Stop a running agent: cancel its workflow and delete the pod so the
  // cluster resources (CPU/memory) are freed, then mark it 'stopped'. The DB
  // row is kept so the agent can be brought back later via deploy(). Unlike
  // restartAgent this does NOT redeploy — that's the whole point: free a slot
  // on the cluster so another agent can start.
  async stopAgent(agentId: string): Promise<void> {
    const agent = await this.agentGateway.findById(agentId);
    if (!agent) return;
    return servingAssistant(agent.isAdmin, () =>
      this.stopServed(agentId, agent),
    );
  }

  private async stopServed(agentId: string, agent: IAgentData): Promise<void> {
    // Mark BEFORE cancel so the dying pod's MODIFIED phase=Failed event
    // (emitted by Argo's cancellation) is recognised as stale by the
    // reconciler and doesn't flip the row from 'stopped' to 'failed'.
    this.deployTracker.mark(agentId);

    // Set 'stopped' (and clear the workflow id) up front so the UI reflects
    // the intent immediately and the controller's syncStatus stops polling the
    // about-to-be-cancelled workflow.
    await this.agentGateway.updateStatus(agentId, 'stopped', null);

    try {
      await this.workflowService.cancelAgentWorkflow(agent.workflowId);
    } catch (err) {
      this.logger.warn(
        `Cancel workflow failed for agent ${agentId}: ${(err as Error).message}`,
      );
    }

    try {
      await this.podGateway.delete(agentId);
    } catch (err) {
      this.logger.warn(
        `Pod cleanup failed for agent ${agentId}: ${(err as Error).message}`,
      );
    }
  }

  /**
   * The agent's creator active in the runtime's access store (RANCH-68), so
   * a User who created it is not asked for a code. Operators arrive as
   * `admin` and need nothing; the assistant has no creator to admit.
   * Best-effort, like the template resync: the deploy runs whatever happens.
   */
  private async admitCreator(agent: IAgentData): Promise<void> {
    if (!agent.createdById || agent.isAdmin) return;
    try {
      const next = storeWithCreatorActive(
        await this.readFile(agent.id, RUNTIME_ACCESS_PATH),
        agent.createdById,
        Date.now(),
      );
      if (next === null) return;
      await this.fileGateway.saveRaw(agent.id, RUNTIME_ACCESS_PATH, next);
      this.logger.log(
        `Agent ${agent.id}: its creator is let in without a code`,
      );
    } catch (err) {
      this.logger.warn(
        `Creator access skipped for agent ${agent.id}: ${(err as Error).message}`,
      );
    }
  }

  /** A file of the agent as text; null when it has none. */
  private async readFile(
    agentId: string,
    path: string,
  ): Promise<string | null> {
    try {
      return (await this.fileGateway.read(agentId, path)).content;
    } catch (err) {
      if (err instanceof NotFoundException) return null;
      throw err;
    }
  }

  /**
   * The rule of who the agent answers that an operator chose and no start
   * has applied yet (RANCH-126); null when none waits, which is nearly every
   * start. One more read per start, and it never stops one.
   */
  private async waitingRule(
    agentId: string,
  ): Promise<AnswerRuleChoiceTypes | null> {
    try {
      return chosenRule(await this.readFile(agentId, ANSWER_RULE_PATH));
    } catch (err) {
      this.logger.warn(
        `Answer rule not looked for on agent ${agentId}: ${(err as Error).message}`,
      );
      return null;
    }
  }

  /**
   * Removes the agent's pod the way a stop removes it, and says whether it
   * was seen gone: a fresh pod list is asked until it shows none or the wait
   * is over. A list that could not be read shows nothing either way, so it
   * never says the pod is gone, and neither does a call that failed.
   */
  private async podGone(agentId: string): Promise<boolean> {
    try {
      await this.podGateway.delete(agentId);
      const deadline = Date.now() + POD_GONE_WAIT_MS;
      for (;;) {
        const read = await this.podGateway.resync();
        const pods = await this.podGateway.list();
        if (read && !pods.some((pod) => pod.agentId === agentId)) return true;
        if (Date.now() >= deadline) return false;
        await new Promise((resolve) => setTimeout(resolve, POD_GONE_POLL_MS));
      }
    } catch (err) {
      this.logger.warn(
        `Old pod of agent ${agentId} not seen gone: ${(err as Error).message}`,
      );
      return false;
    }
  }

  /**
   * Writes the waiting rule into the agent's own store, with its creator,
   * and removes the record (RANCH-126). A running instance writes its copy
   * of that store back about 30 s after a change and when it shuts down,
   * without looking at storage, so a rule written under it is undone by the
   * first stranger who writes to the bot. Hence the caller's order: the old
   * pod is removed, and this runs only once it was seen gone. A rule is
   * written once: kept and written again at the next start, it would undo
   * what a bot administrator chose from the agent's chat in between. The
   * Ranch assistant and an agent with no creator get the rule too.
   * Best-effort, like the creator's write: the deploy runs whatever happens.
   */
  private async applyAnswerRule(agent: IAgentData): Promise<void> {
    try {
      // Read after the wait: a choice made during it is the one that holds,
      // and the record removed below is the one that was written.
      const rule = await this.waitingRule(agent.id);
      if (!rule) return;
      const current = await this.readFile(agent.id, RUNTIME_ACCESS_PATH);
      const admitted =
        agent.createdById && !agent.isAdmin
          ? storeWithCreatorActive(current, agent.createdById, Date.now())
          : null;
      const next = storeWithRule(admitted ?? current, rule);
      if (next === null) {
        this.logger.warn(
          `Agent ${agent.id}: its access store cannot be read, so the rule "${rule}" still waits`,
        );
        return;
      }
      await this.fileGateway.saveRaw(agent.id, RUNTIME_ACCESS_PATH, next);
      await this.fileGateway.delete(agent.id, ANSWER_RULE_PATH);
      this.logger.log(
        `Agent ${agent.id}: answers by the rule "${rule}" from this start`,
      );
    } catch (err) {
      this.logger.warn(
        `Answer rule not applied to agent ${agent.id}: ${(err as Error).message}`,
      );
    }
  }

  async deploy(agentId: string): Promise<void> {
    const agent = await this.agentGateway.findById(agentId);
    if (!agent) return;
    return servingAssistant(agent.isAdmin, () =>
      this.deployServed(agentId, agent),
    );
  }

  private async deployServed(
    agentId: string,
    agent: IAgentData,
  ): Promise<void> {
    const template = await this.templateGateway.findById(agent.templateId);
    if (!template) {
      this.logger.error(
        `Template ${agent.templateId} not found for agent ${agentId}`,
      );
      await this.agentGateway.updateStatus(
        agentId,
        'failed',
        undefined,
        `Template ${agent.templateId} not found`,
      );
      return;
    }
    // Idempotent — restartAgent already marked it, but cold deploys (initial
    // create) call deploy() directly without going through restartAgent.
    this.deployTracker.mark(agentId);
    const rule = await this.waitingRule(agentId);
    // Before the pod pulls its files: the creator writes to it without a
    // code (RANCH-68). With a rule waiting the two are one write, made after
    // the stamp and once the old pod is gone (applyAnswerRule).
    if (!rule) await this.admitCreator(agent);
    // 'initial' iff this agent has never been deployed — persisted so the UI
    // can tell a first start from a restart even after a page reload.
    // 'start' when it held no instance at this moment (stopped or failed):
    // nothing is being replaced, so the consoles show no "previous instance
    // stopped" step (CLEAN-247). `agent` was read before anything below
    // writes a status, so this is the status the launch found.
    const launchContext: LaunchContextTypes =
      agent.firstDeployedAt === null
        ? 'initial'
        : agent.status === 'stopped' || agent.status === 'failed'
          ? 'start'
          : 'restart';
    // Mark deploying BEFORE submitting the workflow. Submit + getStatus take
    // seconds — long enough for the pod to come up and AgentStatusService to
    // flip status to 'running'. If we wrote status here after submit we'd
    // overwrite that 'running' with 'deploying' (last-writer-wins race).
    // markDeployStarted also stamps lastDeployStartedAt — the anchor of the
    // drift-detection grace window — and clears any stale statusReason.
    await this.agentGateway.markDeployStarted(agentId, launchContext);
    if (rule) {
      const gone = await this.podGone(agentId);
      // The wait is long enough for somebody to press Stop or to delete the
      // agent: either holds, and nothing is written for a start not made.
      const now = await this.agentGateway.findById(agentId);
      if (!now || now.status === 'stopped') {
        this.logger.log(
          `Agent ${agentId}: ${now ? 'stopped' : 'deleted'} while its start waited for the old pod, so it is not started`,
        );
        return;
      }
      if (gone) await this.applyAnswerRule(agent);
      else {
        this.logger.warn(
          `Agent ${agentId}: its pod was not seen gone within the wait, so the rule that waits is not written and the next start applies it`,
        );
        await this.admitCreator(agent);
      }
    }
    // Deploy-time misconfiguration signal (non-blocking, best-effort): empty
    // bridle settings produce a pod that can never register on the hub, so
    // flag it NOW instead of waiting for the unreachable sweep. The reason
    // survives the whole 'deploying' phase (markDeployStarted just cleared
    // the previous one) and is cleared by the reconciler's promotion.
    try {
      const bridleWarning = await this.workflowService.checkBridleSettings();
      if (bridleWarning) {
        this.logger.warn(`Agent ${agentId}: ${bridleWarning}`);
        await this.agentGateway.setStatusReason(agentId, bridleWarning);
      }
    } catch (err) {
      this.logger.warn(
        `Bridle settings check failed for agent ${agentId}: ${(err as Error).message}`,
      );
    }
    try {
      // Every agent gets a JWT scoped to its own id, with the role Agent
      // (self-only endpoints — needed so the runtime can fetch its MCP list
      // at boot). The assistant's is no different (RANCH-79): what it may do
      // at the tools is read from its row on every call, not from the token.
      const ranchApiToken = await this.authService.issueAgentServiceToken(
        agent.id,
      );
      const workflowId = await this.workflowService.submitAgentWorkflow(
        agent,
        template.image,
        ranchApiToken,
      );
      // Only attach the new workflowId — never touch status post-submit.
      // Reconciler is the single source of truth for 'running'.
      await this.agentGateway.setWorkflowId(agentId, workflowId);
      await this.agentGateway.setFirstDeployedAt(agentId);
    } catch (err) {
      this.logger.error(
        `Workflow submit failed for agent ${agentId}: ${(err as Error).message}`,
      );
      // The reason shown to users below is generic on purpose, so this is
      // the only place the real one reaches the team.
      captureBackgroundError(err, 'agent.deploy');
      // Generic on purpose: statusReason is served on public agent endpoints,
      // and raw submit errors can carry internal detail (Argo endpoints,
      // auth specifics). The one exception names no such detail: a run from
      // source whose cluster is down (submitFailureReason). The full message
      // is in the server log above.
      await this.agentGateway.updateStatus(
        agentId,
        'failed',
        undefined,
        submitFailureReason(err, process.env),
      );
    }
  }

  // Mirror the template's currently-attached skills (from DB) into the
  // agent's S3 prefix as `.agent/skills/<name>/`. Always wipes the prefix
  // first so detached skills disappear too. Best-effort — a failure here
  // shouldn't block deploy / restart.
  /** Whether the agent's creator is, today, a person of the User role. */
  private async isUsersOwn(createdById?: string | null): Promise<boolean> {
    if (!createdById || !this.users) return false;
    const creator = await this.users.findById(createdById);
    return carriesOwnAgentGuard(creator?.role);
  }

  async syncSkillsFromTemplate(
    agentId: string,
    templateId: string,
    createdById?: string | null,
  ): Promise<void> {
    try {
      const template = await this.templateGateway.findById(templateId);
      if (!template) return;
      const skills =
        template.skillIds.length > 0
          ? await this.skillGateway.findByIds(template.skillIds)
          : [];
      const bundles = skills.map((s) => ({
        name: s.name,
        body: s.body,
        files: s.files,
      }));
      // A User's own agent carries its limits with its template's skills,
      // written again on every create and start (RANCH-71).
      if (await this.isUsersOwn(createdById)) {
        bundles.push(OWN_AGENT_GUARD_SKILL);
      }
      const written = await this.fileGateway.syncSkills(agentId, bundles);
      this.logger.log(
        `Synced ${skills.length} skill(s) into agent ${agentId} (${written} file(s) written)`,
      );
    } catch (err) {
      this.logger.warn(
        `Skill sync failed for agent ${agentId}: ${(err as Error).message}`,
      );
    }
  }
}
