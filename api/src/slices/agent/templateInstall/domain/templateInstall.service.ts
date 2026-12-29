import {
  Injectable,
  Logger,
  BadRequestException,
  ConflictException,
} from '@nestjs/common';
import * as fs from 'fs/promises';
import * as path from 'path';
import { ITemplateGateway, ITemplateData } from '#/agent/template/domain';
import {
  manifestAsRead,
  sourceUrlAsRead,
} from '#/agent/template/domain/manifestAsRead';
import type { TemplateAudienceTypes } from '#/agent/template/domain/template.types';
import { ITemplateFileGateway } from '#/agent/templateFile/domain';
import { isSecretStorePath } from '#/agent/file/domain/secretStorePaths';
import { IMcpServerGateway } from '#/mcpServer/domain/mcpServer.gateway';
import { McpServerService } from '#/mcpServer/domain/mcpServer.service';
import { ISkillGateway } from '#/skill/domain/skill.gateway';
import { PaddockScenarioService } from '#/paddock/scenario/domain/scenario.service';
import { IManifestGateway } from './manifest.gateway';
import { IArchiveGateway } from './archive.gateway';
import { IGitGateway } from './git.gateway';
import { outsideArchiveRefusal } from './archivePath';
import { metadataWithoutTexts, textsFromManifest } from './manifestTexts';
import { OUTSIDE_ADDRESS_REFUSED } from '#/setup/outsideAddress/outsideAddress';
import {
  IManifest,
  IInstallParamValues,
  IInstallSecretValues,
  IInstallPreview,
  IInstallResult,
  IExtractedArchive,
  IManifestMcpRef,
} from './templateInstall.types';

/**
 * What an install is about to write, as far as its manifest says: the
 * template it creates or replaces, and the tool servers it would register
 * because the Ranch has none under that id.
 */
export interface IInstallPlan {
  templateId: string;
  /** True when a template with that id exists and would be overwritten. */
  upgrades: boolean;
  createsMcpServerIds: string[];
}

/**
 * Asked with the plan after the archive is parsed and BEFORE anything is
 * written; throwing stops the install with nothing changed. This is where a
 * caller applies a rule about which templates it may replace: the manifest
 * names its own target, so the id is not known until the archive is read
 * (CLEAN-271, what the Ranch assistant is built from).
 */
export type InstallGuard = (plan: IInstallPlan) => Promise<void> | void;

/** Who a newly installed template belongs to, and who sees it (RANCH-61). */
export interface IInstallOwner {
  createdById: string | null;
  audience: TemplateAudienceTypes;
}

const DEFAULT_IMAGE = 'ghcr.io/cleanslice/runtime:latest';
// Realistic minimum for the runtime + a headless Chromium launched by
// browser_play. The old 500m/512Mi default OOMed Chromium on every
// X/Instagram screenshot. Mirror this in template.prisma's @default and
// in template.mapper.ts's fallback.
const DEFAULT_RESOURCES = { cpu: '2000m', memory: '2Gi' };

// Files in `.agent/` whose contents are rendered against params.
// Binary files would be skipped — the default template ships only text.
const RENDERABLE_EXTENSIONS = new Set([
  '.md',
  '.json',
  '.yml',
  '.yaml',
  '.txt',
]);

// How many left-out files a warning names before it counts the rest: a
// warning is one line a person reads, not a listing.
const LEFT_OUT_NAMED = 20;

/** The tool servers' write path refusing an address under the rule. */
function isAddressRefusal(err: unknown): boolean {
  if (!(err instanceof BadRequestException)) return false;
  const answer = err.getResponse();
  return (
    typeof answer === 'object' &&
    (answer as { code?: unknown }).code === OUTSIDE_ADDRESS_REFUSED
  );
}

@Injectable()
export class TemplateInstallService {
  private readonly logger = new Logger(TemplateInstallService.name);

  constructor(
    private readonly archiveGateway: IArchiveGateway,
    private readonly gitGateway: IGitGateway,
    private readonly manifestGateway: IManifestGateway,
    private readonly templateGateway: ITemplateGateway,
    private readonly templateFileGateway: ITemplateFileGateway,
    private readonly mcpServerGateway: IMcpServerGateway,
    private readonly skillGateway: ISkillGateway,
    private readonly scenarioService: PaddockScenarioService,
    private readonly mcpServers: McpServerService,
  ) {}

  // ===== public entry points =====

  async preview(
    zip: Buffer,
    suppliedParams: IInstallParamValues,
  ): Promise<IInstallPreview> {
    const archive = await this.archiveGateway.extractZip(zip);
    try {
      return await this.previewFromExtracted(archive, suppliedParams);
    } finally {
      await archive.cleanup();
    }
  }

  async install(
    zip: Buffer,
    suppliedParams: IInstallParamValues,
    suppliedSecrets: IInstallSecretValues = {},
    guard?: InstallGuard,
    owner?: IInstallOwner,
  ): Promise<IInstallResult> {
    const archive = await this.archiveGateway.extractZip(zip);
    try {
      return await this.installFromExtracted(
        archive,
        suppliedParams,
        suppliedSecrets,
        { sourceType: 'zip' },
        guard,
        owner,
      );
    } finally {
      await archive.cleanup();
    }
  }

  async previewFromGit(
    url: string,
    ref: string | undefined,
    suppliedParams: IInstallParamValues,
  ): Promise<IInstallPreview> {
    const archive = await this.gitGateway.clone(url, ref);
    try {
      return await this.previewFromExtracted(archive, suppliedParams);
    } finally {
      await archive.cleanup();
    }
  }

  async installFromGit(
    url: string,
    ref: string | undefined,
    suppliedParams: IInstallParamValues,
    suppliedSecrets: IInstallSecretValues = {},
    guard?: InstallGuard,
    owner?: IInstallOwner,
  ): Promise<IInstallResult> {
    const archive = await this.gitGateway.clone(url, ref);
    try {
      return await this.installFromExtracted(
        archive,
        suppliedParams,
        suppliedSecrets,
        { sourceType: 'git', sourceUrl: url },
        guard,
        owner,
      );
    } finally {
      await archive.cleanup();
    }
  }

  // ===== shared internals =====

  private async previewFromExtracted(
    archive: IExtractedArchive,
    suppliedParams: IInstallParamValues,
  ): Promise<IInstallPreview> {
    const { manifest, agentDir, scenariosDir } =
      await this.parseFromArchive(archive);
    this.manifestGateway.validateParams(manifest, suppliedParams);

    const existing = await this.templateGateway.findById(manifest.metadata.id);
    const warnings = await this.collectWarnings(manifest, existing);
    warnings.push(...textsFromManifest(manifest.metadata).warnings);

    // Counted as an install would upload them: without the files it leaves
    // out, which the preview names as the install will (RANCH-79).
    const [agentSet, scenarioFiles] = await Promise.all([
      this.agentFilesOf(agentDir),
      scenariosDir ? this.countFiles(scenariosDir) : Promise.resolve(0),
    ]);
    const agentFiles = agentSet.kept.length;
    warnings.push(...this.leftOutWarning(agentSet.leftOut));

    const declaredSkills = await Promise.all(
      (manifest.skills ?? []).map(async (s) => ({
        id: s.id,
        resolved: !!(await this.skillGateway.findById(s.id)),
      })),
    );
    const declaredMcp = await Promise.all(
      (manifest.mcp ?? []).map(async (m) => ({
        id: m.id,
        resolved: !!(await this.mcpServerGateway.findById(m.id)),
      })),
    );

    return {
      manifest,
      willCreate: !existing,
      willUpgrade: !!existing,
      existingTemplateId: existing?.id,
      declared: {
        skills: declaredSkills,
        mcp: declaredMcp,
        secrets: (manifest.secrets ?? []).map((s) => ({
          name: s.name,
          required: s.required ?? true,
        })),
      },
      files: { agentFiles, scenarioFiles },
      warnings,
    };
  }

  private async installFromExtracted(
    archive: IExtractedArchive,
    suppliedParams: IInstallParamValues,
    suppliedSecrets: IInstallSecretValues,
    provenance: { sourceType: 'zip' | 'git'; sourceUrl?: string },
    guard?: InstallGuard,
    owner?: IInstallOwner,
  ): Promise<IInstallResult> {
    const { manifest, agentDir, scenariosDir } =
      await this.parseFromArchive(archive);
    const params = this.manifestGateway.validateParams(
      manifest,
      suppliedParams,
    );

    const existing = await this.templateGateway.findById(manifest.metadata.id);
    if (guard) {
      const createsMcpServerIds: string[] = [];
      for (const m of manifest.mcp ?? []) {
        if (!(await this.mcpServerGateway.findById(m.id))) {
          createsMcpServerIds.push(m.id);
        }
      }
      await guard({
        templateId: manifest.metadata.id,
        upgrades: existing !== null,
        createsMcpServerIds,
      });
    }
    const warnings = await this.collectWarnings(manifest, existing);
    const { texts, warnings: textWarnings } = textsFromManifest(
      manifest.metadata,
    );
    warnings.push(...textWarnings);

    // Same version + already installed → no-op (idempotent).
    if (existing && this.sameVersion(existing, manifest)) {
      return {
        templateId: existing.id,
        templateName: existing.name,
        filesUploaded: 0,
        scenariosSeeded: 0,
        mcpAttached: existing.mcpServerIds,
        skillsAttached: existing.skillIds,
        unresolvedMcp: [],
        unresolvedSkills: [],
        warnings: [
          ...warnings,
          `template ${manifest.metadata.id}@${manifest.metadata.version} already installed — no-op`,
        ],
      };
    }

    // Lower version on top of installed → reject.
    if (existing && this.compareSemver(manifest, existing) < 0) {
      throw new ConflictException(
        `Cannot downgrade template ${manifest.metadata.id} — installed version (${existing.version ?? 'unknown'}) is newer than ${manifest.metadata.version}`,
      );
    }

    // Create or upgrade — populate provenance fields so future installs
    // can do real version comparisons and audits.
    // The row keeps the manifest as it is read, never as the archive wrote
    // it: a credential a manifest spells out goes to the tool server it is
    // for (`bootstrapMcpServer`, from the parsed manifest) and nowhere else,
    // and the address is kept without what it was cloned with (RANCH-79).
    const manifestJson = manifestAsRead({
      ...manifest,
      metadata: metadataWithoutTexts(manifest.metadata),
    });
    const sourceUrl = sourceUrlAsRead(provenance.sourceUrl);
    const paddockConfig = scenariosDir
      ? await this.readPaddockConfig(scenariosDir)
      : null;
    if (!existing) {
      await this.templateGateway.createWithId({
        id: manifest.metadata.id,
        name: manifest.metadata.name,
        description: manifest.metadata.description,
        ...texts,
        image: DEFAULT_IMAGE,
        defaultResources: DEFAULT_RESOURCES,
        sourceType: provenance.sourceType,
        ...(sourceUrl !== null && { sourceUrl }),
        version: manifest.metadata.version,
        manifestJson,
        ...(paddockConfig ? { paddockConfig } : {}),
        // The installer is the creator; an upgrade keeps both (RANCH-61).
        createdById: owner?.createdById ?? null,
        audience: owner?.audience ?? 'private',
      });
    } else {
      await this.templateGateway.update(existing.id, {
        name: manifest.metadata.name,
        description: manifest.metadata.description,
        // Only the keys the file has: the rest stays as the operator left it.
        ...texts,
        version: manifest.metadata.version,
        sourceType: provenance.sourceType,
        sourceUrl,
        manifestJson,
        ...(paddockConfig ? { paddockConfig } : {}),
      });
    }

    // Files: wipe on upgrade so removed files are actually gone, then
    // upload the rendered set. New install → S3 prefix is empty already.
    if (existing) {
      await this.templateFileGateway.wipe(existing.id);
    }

    const { uploaded: filesUploaded, leftOut } = await this.uploadAgentFiles(
      manifest.metadata.id,
      agentDir,
      params,
    );
    warnings.push(...this.leftOutWarning(leftOut));

    // Resolve skills + attach. Missing → warning; install proceeds.
    const skillRefs = manifest.skills ?? [];
    const resolvedSkills: string[] = [];
    const unresolvedSkills: string[] = [];
    for (const s of skillRefs) {
      const found = await this.skillGateway.findById(s.id);
      if (found) resolvedSkills.push(s.id);
      else unresolvedSkills.push(s.id);
    }
    if (unresolvedSkills.length > 0) {
      warnings.push(
        `Skills not found in registry, skipped: ${unresolvedSkills.join(', ')}`,
      );
    }
    await this.templateGateway.setSkills(manifest.metadata.id, resolvedSkills);

    const mcpRefs = manifest.mcp ?? [];
    const resolvedMcp: string[] = [];
    const unresolvedMcp: string[] = [];
    const failedMcp: string[] = [];
    const createdMcp: string[] = [];
    for (const m of mcpRefs) {
      const found = await this.mcpServerGateway.findById(m.id);
      if (found) {
        resolvedMcp.push(m.id);
        continue;
      }
      // Not in registry — try to bootstrap from manifest fields.
      if (m.url && m.transport) {
        try {
          const created = await this.bootstrapMcpServer(m, suppliedSecrets);
          resolvedMcp.push(created.id);
          createdMcp.push(created.id);
        } catch (err) {
          // Not among the "missing url/transport" ones: it had both.
          failedMcp.push(m.id);
          warnings.push(
            `Failed to create McpServer ${m.id}: ${(err as Error).message}${
              isAddressRefusal(err)
                ? ' An address a template names is judged without the Owner’s list, so listing the host does not add this server here: add it by hand under MCP servers.'
                : ''
            }`,
          );
        }
      } else {
        unresolvedMcp.push(m.id);
      }
    }
    if (unresolvedMcp.length > 0) {
      warnings.push(
        `MCP servers not found in registry and missing url/transport in manifest — skipped: ${unresolvedMcp.join(', ')}`,
      );
    }
    if (createdMcp.length > 0) {
      warnings.push(
        `MCP servers auto-created from manifest: ${createdMcp.join(', ')} — verify auth in admin if not supplied as secret.`,
      );
    }
    await this.templateGateway.setMcps(manifest.metadata.id, resolvedMcp);

    // Seed paddock scenarios via the shared service.
    // Strict-ensure on upgrade: wipe existing template-scoped scenarios
    // first so removed YAMLs disappear from the DB.
    const seedResult = scenariosDir
      ? await this.scenarioService.seedFromDir(
          manifest.metadata.id,
          scenariosDir,
          { wipeExisting: existing !== null },
        )
      : { seeded: 0, skipped: 0, total: 0 };
    const scenariosSeeded = seedResult.seeded;
    if (seedResult.skipped > 0) {
      warnings.push(
        `${seedResult.skipped} of ${seedResult.total} paddock scenarios were skipped (invalid shape) — see api logs.`,
      );
    }

    return {
      templateId: manifest.metadata.id,
      templateName: manifest.metadata.name,
      filesUploaded,
      scenariosSeeded,
      mcpAttached: resolvedMcp,
      skillsAttached: resolvedSkills,
      unresolvedMcp: [...unresolvedMcp, ...failedMcp],
      unresolvedSkills,
      warnings,
    };
  }

  // Create an McpServer from a manifest entry. Used at install when the
  // target ranch's registry doesn't already have this MCP. authValue is
  // resolved against suppliedSecrets when the manifest stores a
  // `$secret:NAME` reference; otherwise null and the operator must set
  // it via admin → MCP servers afterwards.
  private async bootstrapMcpServer(
    m: IManifestMcpRef,
    suppliedSecrets: IInstallSecretValues,
  ): Promise<{ id: string }> {
    // Through the tool servers' one write path, so the address is held to
    // the outside-address rule (RANCH-79). It comes out of a manifest
    // somebody else wrote, so it is judged without the Owner's internal
    // host list; a refusal becomes a warning of this install, and the
    // operator registers the server by hand.
    const created = await this.mcpServers.create(
      {
        id: m.id,
        name: m.name ?? m.id,
        description: m.description ?? null,
        url: m.url as string,
        transport: m.transport,
        authType: m.authType ?? 'none',
        authValue: this.resolveSecretReference(m.authValue, suppliedSecrets),
        // Never from the archive. `builtIn` marks the servers this API
        // seeds itself: it puts a row first in every list and makes it
        // undeletable, and an archive is somebody else's file (CLEAN-271).
        builtIn: false,
      },
      { announced: true },
    );
    return { id: created.id };
  }

  // Returns the resolved value for a `$secret:NAME` reference, or the
  // literal value if it isn't a reference, or null when undefined or
  // unresolved. Bare value passes through (rare — secrets shouldn't be
  // bundled in the manifest).
  private resolveSecretReference(
    value: string | null | undefined,
    secrets: IInstallSecretValues,
  ): string | null {
    if (value === undefined || value === null || value === '') return null;
    const match = /^\$secret:([A-Za-z_][A-Za-z0-9_]*)$/.exec(value);
    if (!match) return value;
    return secrets[match[1]] ?? null;
  }

  // ---- internals ----

  private async parseFromArchive(archive: IExtractedArchive): Promise<{
    manifest: IManifest;
    agentDir: string;
    scenariosDir: string | null;
  }> {
    // Everything below is read under this directory and nowhere else
    // (RANCH-79). Its real path, so that what the disk says about a
    // candidate can be compared with it.
    const root = await fs.realpath(archive.rootDir);
    const manifestPath = await this.locateManifest(root);
    const yamlSource = await fs.readFile(manifestPath, 'utf8');
    const manifest = this.manifestGateway.parse(yamlSource);

    const templateRoot = path.dirname(manifestPath);
    const agentDir = await this.confine(
      root,
      path.resolve(templateRoot, manifest.files.agent),
      'files.agent',
    );
    if (!agentDir || !(await this.dirExists(agentDir))) {
      throw new BadRequestException(
        `archive: files.agent directory not found at ${manifest.files.agent}`,
      );
    }

    // A paddock the archive does not carry is "no scenarios", not a fault:
    // an exported template names the directory even when it packs nothing
    // there. `scenarios` may be missing beside a `config.json` that is read.
    let scenariosDir: string | null = null;
    if (manifest.files.paddock) {
      const paddockDir = await this.confine(
        root,
        path.resolve(templateRoot, manifest.files.paddock),
        'files.paddock',
      );
      if (paddockDir && (await this.dirExists(paddockDir))) {
        const named = path.join(paddockDir, 'scenarios');
        scenariosDir =
          (await this.confine(root, named, 'files.paddock')) ?? named;
      }
    }
    return { manifest, agentDir, scenariosDir };
  }

  /**
   * `candidate` as the disk resolves it, links followed, or null when there
   * is nothing there. Refused when it is anywhere but under `root`: the
   * manifest gateway already refuses a path that reads as outside, and this
   * is the same rule asked of the disk, where a directory that reads as
   * inside can be a link to the host's own files (a cloned repository can
   * carry one; a zip cannot).
   */
  private async confine(
    root: string,
    candidate: string,
    field: string,
  ): Promise<string | null> {
    let real: string;
    try {
      real = await fs.realpath(candidate);
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code === 'ENOENT' || code === 'ENOTDIR') return null;
      // A path that cannot be resolved (a loop of links) is not read either.
      throw outsideArchiveRefusal(field);
    }
    if (real !== root && !real.startsWith(root + path.sep)) {
      throw outsideArchiveRefusal(field);
    }
    return real;
  }

  // The manifest may be at archive root, or one level deep (zips of a
  // folder typically contain one top-level dir). Accept either name:
  // `agent.yaml` is preferred going forward; `template.yaml` is kept
  // for legacy zips and matches the historical default-template repo.
  private async locateManifest(rootDir: string): Promise<string> {
    const candidates = ['agent.yaml', 'template.yaml'];
    for (const name of candidates) {
      const direct = path.join(rootDir, name);
      if (await this.fileExists(direct)) return direct;
    }

    const entries = await fs.readdir(rootDir, { withFileTypes: true });
    const dirs = entries.filter((e) => e.isDirectory());
    if (dirs.length === 1) {
      for (const name of candidates) {
        const nested = path.join(rootDir, dirs[0].name, name);
        if (await this.fileExists(nested)) return nested;
      }
    }
    throw new BadRequestException(
      'archive: manifest (agent.yaml or template.yaml) not found at archive root',
    );
  }

  private async uploadAgentFiles(
    templateId: string,
    agentDir: string,
    params: IInstallParamValues,
  ): Promise<{ uploaded: number; leftOut: string[] }> {
    // Files from the manifest's `.agent/` dir are stored at the template's
    // S3 prefix root — WITHOUT the `.agent/` segment. The runtime maps its
    // local agentDir (e.g. `.agent/`) 1:1 onto the agent's S3 prefix, so
    // a leading `.agent/` here would land at `.agent/.agent/` on the pod
    // and be ignored. `.paddock/config.json` lives in the
    // Template.paddockConfig column; scenarios become DB rows.
    const { kept, leftOut } = await this.agentFilesOf(agentDir);
    const uploads: { path: string; buffer: Buffer; contentType?: string }[] =
      [];
    for (const { abs, rel } of kept) {
      const buffer = await fs.readFile(abs);
      const ext = path.extname(abs).toLowerCase();
      const finalBuffer = RENDERABLE_EXTENSIONS.has(ext)
        ? Buffer.from(
            this.manifestGateway.render(buffer.toString('utf8'), params),
            'utf8',
          )
        : buffer;
      uploads.push({ path: rel, buffer: finalBuffer });
    }

    if (uploads.length > 0) {
      await this.templateFileGateway.uploadMany(templateId, uploads);
    }
    return { uploaded: uploads.length, leftOut };
  }

  /**
   * The files an archive ships for the agent, by their path in the
   * template, and those among them that are left out (RANCH-79). A
   * template's files are copied to the same paths in the workspace of every
   * agent made from it, so a file on a secret-store path is never read and
   * never uploaded: the gateway would refuse it, and one stray file should
   * not fail a whole install. It is named in the result instead.
   */
  private async agentFilesOf(agentDir: string): Promise<{
    kept: { abs: string; rel: string }[];
    leftOut: string[];
  }> {
    const kept: { abs: string; rel: string }[] = [];
    const leftOut: string[] = [];
    for (const abs of await this.collectFiles(agentDir)) {
      const rel = path.relative(agentDir, abs).split(path.sep).join('/');
      if (isSecretStorePath(rel)) leftOut.push(rel);
      else kept.push({ abs, rel });
    }
    return { kept, leftOut: leftOut.sort() };
  }

  /** The warning for files left out of an install, or none. */
  private leftOutWarning(leftOut: string[]): string[] {
    if (leftOut.length === 0) return [];
    const named = leftOut.slice(0, LEFT_OUT_NAMED).join(', ');
    const more =
      leftOut.length > LEFT_OUT_NAMED
        ? ` and ${leftOut.length - LEFT_OUT_NAMED} more`
        : '';
    return [
      `Left out of the template: ${named}${more}. These paths are an agent's secret stores (its secrets, channel settings and saved browser sessions), and a template brings nothing into them.`,
    ];
  }

  // Reads `.paddock/config.json` from the directory that holds `scenarios/`.
  // Returns null when missing or invalid JSON — install proceeds without
  // setting the column, leaving any existing value alone.
  private async readPaddockConfig(
    scenariosDir: string,
  ): Promise<Record<string, unknown> | null> {
    const paddockDir = path.dirname(scenariosDir);
    const configPath = path.join(paddockDir, 'config.json');
    if (!(await this.fileExists(configPath))) return null;
    try {
      const raw = await fs.readFile(configPath, 'utf8');
      const parsed: unknown = JSON.parse(raw);
      if (
        typeof parsed !== 'object' ||
        parsed === null ||
        Array.isArray(parsed)
      ) {
        return null;
      }
      return parsed as Record<string, unknown>;
    } catch (err) {
      this.logger.warn(
        `Failed to parse .paddock/config.json: ${(err as Error).message}`,
      );
      return null;
    }
  }

  private async collectWarnings(
    manifest: IManifest,
    existing: ITemplateData | null,
  ): Promise<string[]> {
    const warnings: string[] = [];
    const req = manifest.requirements?.ranchRuntime;
    if (req && !this.runtimeSatisfies(req)) {
      warnings.push(
        `Manifest requires ranchRuntime "${req}" — current runtime may not satisfy this. Install will proceed; verify compatibility manually.`,
      );
    }
    if (existing) {
      warnings.push(
        `Template "${manifest.metadata.id}" already exists — this will be treated as an upgrade. User-edited managed files may be overwritten.`,
      );
    }
    return warnings;
  }

  // v1: warning-only check. We don't have a strong runtime version source
  // here yet, so this always passes. Hook for phase b.
  private runtimeSatisfies(_range: string): boolean {
    return true;
  }

  private sameVersion(existing: ITemplateData, manifest: IManifest): boolean {
    return (
      existing.version !== null &&
      existing.version === manifest.metadata.version
    );
  }

  // Returns -1 if manifest < existing, 0 if equal, 1 if manifest > existing.
  // Falls back to 0 (treat as upgrade, not downgrade) when either side has
  // no recorded version — be conservative rather than blocking the operator.
  private compareSemver(manifest: IManifest, existing: ITemplateData): number {
    if (!existing.version) return 0;
    return this.semverCompare(manifest.metadata.version, existing.version);
  }

  private semverCompare(a: string, b: string): number {
    const parts = (s: string) => {
      const [main] = s.split(/[-+]/);
      return main.split('.').map((n) => parseInt(n, 10) || 0);
    };
    const A = parts(a);
    const B = parts(b);
    for (let i = 0; i < Math.max(A.length, B.length); i++) {
      const x = A[i] ?? 0;
      const y = B[i] ?? 0;
      if (x > y) return 1;
      if (x < y) return -1;
    }
    return 0;
  }

  private async collectFiles(root: string): Promise<string[]> {
    const out: string[] = [];
    const stack = [root];
    while (stack.length > 0) {
      const dir = stack.pop()!;
      const entries = await fs.readdir(dir, { withFileTypes: true });
      for (const e of entries) {
        const abs = path.join(dir, e.name);
        if (e.isDirectory()) stack.push(abs);
        else if (e.isFile()) out.push(abs);
      }
    }
    return out;
  }

  private async countFiles(root: string): Promise<number> {
    if (!(await this.dirExists(root))) return 0;
    return (await this.collectFiles(root)).length;
  }

  // `lstat`, not `stat`: a link is not a file here, wherever it points. The
  // manifest and the paddock config are read by name, and a link under
  // either name would be read from wherever it leads (RANCH-79).
  private async fileExists(p: string): Promise<boolean> {
    try {
      const s = await fs.lstat(p);
      return s.isFile();
    } catch {
      return false;
    }
  }

  private async dirExists(p: string): Promise<boolean> {
    try {
      const s = await fs.stat(p);
      return s.isDirectory();
    } catch {
      return false;
    }
  }
}
