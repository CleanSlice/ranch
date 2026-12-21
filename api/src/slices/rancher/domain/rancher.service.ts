import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import * as path from 'path';
import { createHash } from 'crypto';
import { promises as fs } from 'fs';
import { ITemplateGateway, ITemplateData } from '#/agent/template/domain';
import {
  ITemplateFileGateway,
  ITemplateFileUpload,
} from '#/agent/templateFile/domain';
import { IAgentGateway, IAgentData } from '#/agent/agent/domain';
import { AssistantPromotionService } from '#/agent/assistantBuild/domain/assistantPromotion.service';
import { ILlmGateway } from '#/llm/domain';
import { ISettingGateway } from '#/setting/domain';
import { IMcpServerGateway } from '#/mcpServer/domain';
import { RANCH_MCP_ID } from '#/mcpServer/domain/mcpServer.seeder';
import { IPaddockScenarioGateway } from '#/paddock/scenario/domain';
import { PaddockScenarioService } from '#/paddock/scenario/domain/scenario.service';
import {
  RANCHER_AGENT_NAME,
  RANCHER_TEMPLATE_ID,
  RANCHER_TEMPLATE_NAME,
  RANCHER_TEMPLATE_DEFAULTS,
  IRancherStatus,
  RancherSetupError,
  RancherSetupMissing,
} from './rancher.types';
import { isLocalInstall } from './localInstall';
import { pickRancherLlm, rancherLlmOf } from './rancherLlm';

const SEEDED_HASH_GROUP = 'rancher';
const SEEDED_HASH_NAME = 'seeded_hash';

@Injectable()
export class RancherService implements OnApplicationBootstrap {
  private readonly logger = new Logger(RancherService.name);

  constructor(
    private templateGateway: ITemplateGateway,
    private templateFileGateway: ITemplateFileGateway,
    private agentGateway: IAgentGateway,
    private llmGateway: ILlmGateway,
    private settingGateway: ISettingGateway,
    private mcpServerGateway: IMcpServerGateway,
    private scenarioGateway: IPaddockScenarioGateway,
    private scenarioService: PaddockScenarioService,
    private promotion: AssistantPromotionService,
  ) {}

  // One run at a time, shared by whoever asks while it lasts (RANCH-31).
  // The setup button can be pressed twice, or in two browsers; without this
  // the second press seeds the template again and creates a second agent,
  // which demotes the first admin and redeploys it. An in-process promise is
  // enough BECAUSE the API is one process by design: the hub, the chats and
  // the MCP sessions live in its memory, and it refuses to run as two
  // replicas. Whoever lifts that limit has to move this guard into the
  // database with it.
  private templateRun: Promise<ITemplateData> | null = null;
  private agentRun: Promise<IAgentData> | null = null;

  // Why the last seed of the template left it without files, as the storage
  // said it. Kept so the refusal of `ensureAgent` can show the reason at the
  // stage it belongs to; cleared by a seed that worked.
  private lastSeedFailure: string | null = null;

  // Auto-sync the Rancher template's files + paddock scenarios on every
  // api boot. Compares a content-hash of the local source against the
  // hash recorded after the last successful sync (stored in `settings`):
  //   - hash matches → no-op
  //   - hash differs (new image, edited yml in dev, etc.) → wipe and reseed
  // Skips silently if the template doesn't exist yet — POST /rancher/template
  // will create + seed it on first call.
  async onApplicationBootstrap(): Promise<void> {
    try {
      await this.syncTemplateIfChanged();
    } catch (err) {
      // Best-effort: don't block api startup on a sync failure.
      this.logger.warn(
        `Rancher template auto-sync failed: ${(err as Error).message}`,
      );
    }
  }

  async getStatus(): Promise<IRancherStatus> {
    const [llms, template, admin, hasS3] = await Promise.all([
      this.llmGateway.findAll(),
      this.templateGateway.findById(RANCHER_TEMPLATE_ID),
      this.agentGateway.findAdmin(),
      this.checkS3Configured(),
    ]);
    return {
      hasLlm: llms.some((l) => l.status === 'active'),
      hasS3,
      template,
      admin,
      local: isLocalInstall(process.env),
      rancherLlm: rancherLlmOf(llms, admin),
      templateSeeded: template ? await this.templateHasFiles() : false,
    };
  }

  // Whether the Rancher template holds its files. A template row with no
  // files is what a failed seed leaves behind; a Rancher made from it starts
  // without its instructions. A storage that cannot be listed (no bucket set
  // yet, storage down) answers "no": the status must still answer.
  private async templateHasFiles(): Promise<boolean> {
    try {
      const files = await this.templateFileGateway.list(RANCHER_TEMPLATE_ID);
      return files.length > 0;
    } catch {
      return false;
    }
  }

  // Creates the Ranch admin agent, once (RANCH-31). The whole of the last
  // setup step: the template if it is not there, its files if they are not,
  // the model by rule, then the agent as `POST /agents` with `isAdmin` makes
  // it. It looks before it creates: an admin agent that exists is returned
  // and nothing is touched, so a second press, a second browser or a retry
  // can never replace it. A refusal is a `RancherSetupError`, thrown before
  // anything of the agent exists.
  async ensureAgent(
    creatorId: string | null,
  ): Promise<{ agent: IAgentData; created: boolean }> {
    const existing = await this.agentGateway.findAdmin();
    if (existing) return { agent: existing, created: false };

    // Whoever finds a run under way joins it and is told it was not theirs.
    const started = this.agentRun === null;
    if (!this.agentRun) {
      const run = this.createAdminAgent(creatorId).finally(() => {
        if (this.agentRun === run) this.agentRun = null;
      });
      this.agentRun = run;
    }
    return { agent: await this.agentRun, created: started };
  }

  private async createAdminAgent(
    creatorId: string | null,
  ): Promise<IAgentData> {
    const [llms, hasS3] = await Promise.all([
      this.llmGateway.findAll(),
      this.checkS3Configured(),
    ]);
    const llm = pickRancherLlm(llms);
    const missing: RancherSetupMissing[] = [];
    if (!llm) missing.push('model');
    if (!hasS3) missing.push('storage');
    if (!llm || missing.length > 0) {
      throw new RancherSetupError(
        'setup_incomplete',
        `The Rancher cannot be created yet: ${missing
          .map((step) =>
            step === 'model'
              ? 'no model is connected'
              : 'storage is not set up',
          )
          .join(' and ')}.`,
        missing,
      );
    }

    const template = await this.ensureTemplate();
    if (!(await this.templateHasFiles())) {
      throw new RancherSetupError(
        'template_seed_failed',
        this.lastSeedFailure ??
          'The template files could not be written to storage.',
      );
    }

    // The same steps as any promotion (RANCH-79). No list is shown here: the
    // built-in template is the Owner's before an assistant exists, and this
    // path is taken only while there is none.
    const { agent } = await this.promotion.createAsAssistant(
      {
        name: RANCHER_AGENT_NAME,
        templateId: template.id,
        llmCredentialId: llm.id,
        createdById: creatorId,
      },
      { setup: true },
    );
    if (!agent)
      throw new Error('The Rancher was created and could not be read back');
    return agent;
  }

  // S3 is "configured" once a bucket is set. AWS credentials are OPTIONAL:
  // on EKS the pod authenticates through its IRSA / Pod Identity role via the
  // SDK's default provider chain, so no static keys are needed. When keys are
  // supplied (static keys / local MinIO) they must come as a pair — a lone
  // key or secret is a half-filled, unusable state, so we don't count it.
  // Endpoint/region stay optional (region falls back to us-east-1; blank
  // endpoint means real AWS).
  private async checkS3Configured(): Promise<boolean> {
    const get = async (name: string): Promise<string> => {
      const s = await this.settingGateway.findByKey('integrations', name);
      return typeof s?.value === 'string' ? s.value : '';
    };
    const [bucket, key, secret] = await Promise.all([
      get('s3_bucket'),
      get('aws_access_key_id'),
      get('aws_secret_access_key'),
    ]);
    // both-or-neither: reject a partially-entered credential pair
    const credsConsistent = !!key === !!secret;
    return !!bucket && credsConsistent;
  }

  // Idempotent — returns the existing Rancher template if one exists,
  // otherwise creates it with hardcoded defaults and seeds the template
  // filesystem from the local source (rancher/.agent/, etc.). The image
  // override comes from `agent_defaults.image` if the operator set one
  // in Settings.
  ensureTemplate(): Promise<ITemplateData> {
    if (!this.templateRun) {
      const run = this.ensureTemplateOnce().finally(() => {
        if (this.templateRun === run) this.templateRun = null;
      });
      this.templateRun = run;
    }
    return this.templateRun;
  }

  private async ensureTemplateOnce(): Promise<ITemplateData> {
    const existing = await this.templateGateway.findById(RANCHER_TEMPLATE_ID);
    if (existing) {
      // A template with no files is a seed that failed (RANCH-31). It used
      // to be returned as it was, for ever: the retry is here.
      if (!(await this.templateHasFiles())) await this.seedTemplate();
      return existing;
    }

    const imageSetting = await this.settingGateway.findByKey(
      'agent_defaults',
      'image',
    );
    const overrideImage =
      typeof imageSetting?.value === 'string' ? imageSetting.value : '';

    await this.templateGateway.createWithId({
      id: RANCHER_TEMPLATE_ID,
      name: RANCHER_TEMPLATE_NAME,
      description: RANCHER_TEMPLATE_DEFAULTS.description,
      image: overrideImage || RANCHER_TEMPLATE_DEFAULTS.image,
      defaultResources: RANCHER_TEMPLATE_DEFAULTS.defaultResources,
      // Everybody's before RANCH-61, and the Owner's to change anyway
      // (CLEAN-271): every Administrator still sees it.
      audience: 'admins',
    });

    // Auto-attach the built-in Ranch MCP so a freshly created Rancher agent
    // gets ranch_* tools out of the box. The seeder ensures `mcp-ranch` exists
    // before us; on a brand-new ranch where seed hasn't run yet, skip
    // gracefully — operator can attach it later from the template UI.
    let mcpServerIds: string[] = [];
    if (await this.mcpServerGateway.findById(RANCH_MCP_ID)) {
      mcpServerIds = [RANCH_MCP_ID];
    } else {
      this.logger.warn(
        `Ranch MCP (${RANCH_MCP_ID}) not seeded yet — Rancher template created without it. Attach manually in /mcps.`,
      );
    }

    const withMcps = await this.templateGateway.setMcps(
      RANCHER_TEMPLATE_ID,
      mcpServerIds,
    );

    await this.seedTemplate();
    return withMcps;
  }

  // Files, then scenarios, then the source hash. Best-effort, as it always
  // was: a failure is logged and kept in `lastSeedFailure`, and the caller
  // that needs to know asks `templateHasFiles`.
  private async seedTemplate(): Promise<void> {
    this.lastSeedFailure = await this.seedTemplateFiles();
    await this.seedTemplateScenarios();
    // Record the source hash only if seeds actually populated the template,
    // so a partial seed (e.g. transient S3 hiccup) doesn't trick the
    // next-boot sync into thinking "in sync" against an empty template.
    let filesAfter = 0;
    let scenariosAfter = 0;
    try {
      const [files, scenarios] = await Promise.all([
        this.templateFileGateway.list(RANCHER_TEMPLATE_ID),
        this.scenarioGateway.findAll({ templateId: RANCHER_TEMPLATE_ID }),
      ]);
      filesAfter = files.length;
      scenariosAfter = scenarios.length;
    } catch (err) {
      this.lastSeedFailure ??= (err as Error).message;
    }
    if (filesAfter > 0 && scenariosAfter > 0) {
      const initialHash = await this.computeSourceHash();
      if (initialHash) await this.storeSourceHash(initialHash);
    }
  }

  // Internal — boot-time. Replaces files + scenarios when the local source
  // hash differs from the one stored in settings. Loud about what it does.
  private async syncTemplateIfChanged(): Promise<void> {
    const existing = await this.templateGateway.findById(RANCHER_TEMPLATE_ID);
    if (!existing) return;

    const currentHash = await this.computeSourceHash();
    if (currentHash === null) {
      this.logger.warn(
        'Rancher source hash unavailable (RANCHER_TEMPLATE_DIR / RANCHER_PADDOCK_DIR missing) — skipping auto-sync',
      );
      return;
    }
    const stored = await this.settingGateway.findByKey(
      SEEDED_HASH_GROUP,
      SEEDED_HASH_NAME,
    );
    const storedHash = typeof stored?.value === 'string' ? stored.value : null;
    if (storedHash === currentHash) return;

    this.logger.log(
      `Rancher template source hash changed (${storedHash ?? 'none'} → ${currentHash}) — wiping and reseeding files + scenarios`,
    );
    await this.templateFileGateway.wipe(RANCHER_TEMPLATE_ID);
    await this.deleteTemplateScenarios();
    await this.seedTemplateFiles();
    await this.seedTemplateScenarios();

    // seed methods swallow their own errors (best-effort). Only record the
    // hash once the post-conditions are met — otherwise next boot would
    // assume "in sync" and never retry on an empty template.
    const [filesAfter, scenariosAfter] = await Promise.all([
      this.templateFileGateway.list(RANCHER_TEMPLATE_ID),
      this.scenarioGateway.findAll({ templateId: RANCHER_TEMPLATE_ID }),
    ]);
    if (filesAfter.length === 0 || scenariosAfter.length === 0) {
      this.logger.warn(
        `Rancher sync did not populate the template (files=${filesAfter.length}, scenarios=${scenariosAfter.length}); leaving hash unset so the next boot retries`,
      );
      return;
    }
    await this.storeSourceHash(currentHash);
    this.logger.log(
      `Rancher template synced: ${filesAfter.length} files, ${scenariosAfter.length} scenarios`,
    );
  }

  private async deleteTemplateScenarios(): Promise<void> {
    const scenarios = await this.scenarioGateway.findAll({
      templateId: RANCHER_TEMPLATE_ID,
    });
    for (const s of scenarios) {
      await this.scenarioGateway.delete(s.id);
    }
  }

  private async storeSourceHash(hash: string): Promise<void> {
    await this.settingGateway.upsert(SEEDED_HASH_GROUP, SEEDED_HASH_NAME, {
      value: hash,
      valueType: 'string',
    });
  }

  // SHA-256 of (sorted) {path, contents} entries from the .agent dir and the
  // .paddock/scenarios dir. Returns null if neither dir is reachable —
  // caller treats that as "skip auto-sync, the previous state is fine".
  private async computeSourceHash(): Promise<string | null> {
    const agentDir =
      process.env.RANCHER_TEMPLATE_DIR ??
      path.resolve(process.cwd(), '..', 'rancher', '.agent');
    const paddockDir =
      process.env.RANCHER_PADDOCK_DIR ??
      path.resolve(process.cwd(), '..', 'rancher', '.paddock', 'scenarios');

    const entries: { path: string; sha: string }[] = [];
    let found = false;
    for (const root of [agentDir, paddockDir]) {
      try {
        const files = await this.collectFiles(root);
        for (const f of files) {
          entries.push({
            path: `${path.basename(root)}/${f.path}`,
            sha: createHash('sha256').update(f.buffer).digest('hex'),
          });
        }
        found = true;
      } catch {
        // best-effort; skip missing roots
      }
    }
    if (!found) return null;
    entries.sort((a, b) => a.path.localeCompare(b.path));
    return createHash('sha256').update(JSON.stringify(entries)).digest('hex');
  }

  // Walks the local `.agent/` folder under rancher/ and uploads every file
  // to the template's S3 prefix WITHOUT the `.agent/` segment. Runtime maps
  // its agent dir directly to the agent's S3 prefix, so paths must be stored
  // relative to `.agent/` (otherwise they end up nested as .agent/.agent/…
  // when the runtime pulls). Best-effort — failures are logged but don't
  // abort template creation. Returns why nothing was written, or null when
  // the files are in: the setup step shows that reason (RANCH-31).
  private async seedTemplateFiles(): Promise<string | null> {
    const sourceDir =
      process.env.RANCHER_TEMPLATE_DIR ??
      path.resolve(process.cwd(), '..', 'rancher', '.agent');

    let uploads: ITemplateFileUpload[];
    try {
      uploads = await this.collectFiles(sourceDir);
    } catch (err) {
      this.logger.warn(
        `Rancher template source not found at ${sourceDir}: ${(err as Error).message}`,
      );
      return 'The Rancher template source was not found on the server.';
    }

    if (uploads.length === 0) {
      this.logger.warn(`Rancher template source ${sourceDir} is empty`);
      return 'The Rancher template source on the server is empty.';
    }

    try {
      await this.templateFileGateway.uploadMany(RANCHER_TEMPLATE_ID, uploads);
      this.logger.log(
        `Seeded ${uploads.length} files into template ${RANCHER_TEMPLATE_ID} from ${sourceDir}`,
      );
      return null;
    } catch (err) {
      this.logger.warn(
        `Failed to seed Rancher template files: ${(err as Error).message}`,
      );
      return (err as Error).message;
    }
  }

  private async collectFiles(rootDir: string): Promise<ITemplateFileUpload[]> {
    const out: ITemplateFileUpload[] = [];

    const walk = async (dir: string): Promise<void> => {
      const entries = await fs.readdir(dir, { withFileTypes: true });
      for (const entry of entries) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          await walk(full);
        } else if (entry.isFile()) {
          const buffer = await fs.readFile(full);
          const rel = path.relative(rootDir, full).split(path.sep).join('/');
          out.push({ path: rel, buffer });
        }
      }
    };

    await walk(rootDir);
    return out;
  }

  // Delegates to the shared paddock seeder. Boot-time call paths use
  // RANCHER_PADDOCK_DIR or the local rancher repo as fallback.
  private async seedTemplateScenarios(): Promise<void> {
    const sourceDir =
      process.env.RANCHER_PADDOCK_DIR ??
      path.resolve(process.cwd(), '..', 'rancher', '.paddock', 'scenarios');
    try {
      await this.scenarioService.seedFromDir(RANCHER_TEMPLATE_ID, sourceDir);
    } catch (err) {
      this.logger.warn(
        `Rancher paddock seed failed at ${sourceDir}: ${(err as Error).message}`,
      );
    }
  }
}
