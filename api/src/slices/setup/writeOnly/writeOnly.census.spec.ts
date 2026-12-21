/**
 * A stored secret is write-only, for everybody, the Owner included
 * (CLEAN-275). This spec reads the slices and fails where an answer could
 * carry one past `#/setup/writeOnly`:
 *
 *  1. Every DTO property whose name looks like a credential is filed below:
 *     as an input (a value goes in), as not a secret (a count, an id), or
 *     as an exemption with its reason. A new one fails until it is filed.
 *  2. No response DTO declares a field `SECRET_FIELDS` names. An answer
 *     says `<field>Set`.
 *  3. The settings catalogue files every key, and every key whose name
 *     looks like a credential is `secret: true` (or filed as not one). A
 *     key it does not know is withheld anyway (`settingAsRead`).
 *  4. Every env var `buildAgentEnv` gives a pod is filed as shown or
 *     withheld, and none shown looks like a credential unless filed.
 *  5. A route or a tool that holds a gateway of a secret-bearing store
 *     answers its rows through a presenter, never as the gateway gave them.
 *  6. A route or a tool that holds the raw workspace gateway is filed with
 *     the fixed paths it touches; the file surfaces hold `WorkspaceFiles`,
 *     through which the secret stores are write-only (RANCH-8). A template's
 *     files are copied into its agents' workspaces, so nothing is written
 *     to a template on those paths and the copy skips them (RANCH-79).
 *  7. A template's row is reached in one file and leaves it through one
 *     mapper, which is where a credential a manifest or a repository address
 *     spelled out stops; what is kept is kept in that form too (RANCH-79).
 *
 * And the helpers themselves: what `writeOnly`, `secretWrite`,
 * `envAsRead`, `runtimeServersAsRead` and `scrubSecrets` promise.
 */
import { readFileSync, readdirSync } from 'fs';
import { join, relative, sep } from 'path';
import {
  AGENT_ENV_SHOWN,
  AGENT_ENV_WITHHELD,
} from '#/workflow/domain/agentEnvAsRead';
import { SETTING_CATALOG } from '#/setting/domain/settingCatalog';
import { settingAsRead } from '#/setting/domain/settingAsRead';
import {
  SECRET_FIELDS,
  envAsRead,
  keepUnlessGiven,
  runtimeServersAsRead,
  scrubSecrets,
  secretWrite,
  stripSecretsDeep,
  writeOnly,
} from './writeOnly';

const SLICES = join(__dirname, '..', '..');

function files(dir: string, keep: (path: string) => boolean): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return files(path, keep);
    return keep(path) ? [path] : [];
  });
}

const rel = (path: string) => relative(SLICES, path).split(sep).join('/');
const read = (path: string) =>
  readFileSync(path, 'utf8').replace(/\r\n/g, '\n');

/** A name that looks like a credential. */
const SECRET_SHAPED =
  /(api_?key|auth_?value|token|secret|password|private_?key|cookie|webhook_?url|access_?key|passphrase|credential)/i;

// ── 1 and 2: the DTOs ────────────────────────────────────────

type DtoFiling =
  | { kind: 'input' }
  | { kind: 'flag' }
  | { kind: 'not a secret'; why: string }
  | { kind: 'exempt'; why: string };

const input = { kind: 'input' } as const;
const flag = { kind: 'flag' } as const;
const notSecret = (why: string): DtoFiling => ({ kind: 'not a secret', why });
const exempt = (why: string): DtoFiling => ({ kind: 'exempt', why });

const COUNT = 'a count of tokens, not a token';
const REF = 'the id of a credential row, not its key';

const DTO_FILED: Record<string, DtoFiling> = {
  // What an agent is built from, as the Owner reads it (RANCH-79).
  'BuiltFromToolServerDto.hasCredential': flag,
  'AgentBuiltFromDto.secrets': notSecret(
    'the names of the agent’s secrets, as the Secrets tab lists them; never a value',
  ),
  // Inputs: a value goes in and is never read back.
  'CreateLlmCredentialDto.apiKey': input,
  'UpdateLlmCredentialDto.apiKey': input,
  'CreateMcpServerDto.authValue': input,
  'UpdateMcpServerDto.authValue': input,
  'TelegramChannelConfigDto.botToken': input,
  'SaveNotificationDestinationDto.webhookUrl': input,
  'SaveNotificationDestinationDto.botToken': input,
  'ConnectPeerDto.token': input,
  'PreviewPeerUrlDto.token': input,
  'InstallFromGitDto.secrets': input,
  'ImportStateDto.cookies': input,
  'ImportCookiesDto.cookies': input,
  'ShareResolveRequestDto.token': input,
  'ShareVisitorRequestDto.token': input,
  'CreateOwnerDto.password': input,
  'LoginDto.password': input,
  'RegisterDto.password': input,
  'CreateUserDto.password': input,

  // What an answer says instead of the value.
  'LlmCredentialDto.apiKeySet': flag,
  'McpServerDto.authValueSet': flag,
  'AgentMcpDto.authValueSet': flag,
  'TelegramChannelConfigViewDto.botTokenSet': flag,
  'SettingDto.secret': notSecret('says whether the value is withheld'),
  'SecretListDto.secrets': notSecret(
    'names, set and updatedAt (SecretEntryDto): no value',
  ),
  'InstallDeclaredDto.secrets': notSecret(
    'the names a manifest declares and whether each is required',
  ),
  'CatalogueItemDto.secretEnvKey': notSecret(
    'the env var name an integration is exposed under',
  ),
  'CatalogueItemDto.secretHelp': notSecret('help text for the field'),
  'ImportStateResponseDto.cookies': notSecret('how many cookies were stored'),
  'ExtensionImportStateResponseDto.cookies': notSecret(
    'how many cookies were stored',
  ),
  'AgentDto.llmCredentialId': notSecret(REF),
  'CreateAgentDto.llmCredentialId': notSecret(REF),
  'TemplateDto.llmCredentialId': notSecret(REF),
  'CreateTemplateDto.llmCredentialId': notSecret(REF),
  'PaddockJudgeConfigDto.credentialIds': notSecret(REF),
  'RunPaddockJudgeOverrideDto.credentialIds': notSecret(REF),
  'GeneratePaddockScenarioDto.credentialId': notSecret(REF),
  'SkillDto.tokenEstimate': notSecret(COUNT),
  'InstallationStatsBoardDto.tokens': notSecret(COUNT),
  'InstallationStatsDayModelDto.tokens': notSecret(COUNT),
  'InstallationStatsAgentDto.tokens': notSecret(COUNT),
  'UsageDailyEntryDto.inputTokens': notSecret(COUNT),
  'UsageDailyEntryDto.outputTokens': notSecret(COUNT),
  'UsageTotalsDto.inputTokens': notSecret(COUNT),
  'UsageTotalsDto.outputTokens': notSecret(COUNT),
  'UsageTodayDto.inputTokens': notSecret(COUNT),
  'UsageTodayDto.outputTokens': notSecret(COUNT),

  // Credentials minted for the caller and handed over once: not a stored
  // secret read back, but the thing the call is for.
  'CreatedApiKeyDto.apiKey': exempt(
    'the new API key, returned once at creation (the row; the plaintext is shown once and stored hashed)',
  ),
  'AuthDto.accessToken': exempt('the session the caller just signed in to'),
  'EmbedTokenResultDto.token': exempt(
    'a short-lived embed JWT minted on request',
  ),
  'IssueExtensionTokenResponseDto.token': exempt(
    'the browser extension token, minted for the caller and shown once',
  ),
  'IssueIntegrationExtensionTokenResponseDto.token': exempt(
    'the browser extension token, minted for the caller and shown once',
  ),
  'ShareLinkDto.token': exempt(
    'a share link is made to be handed out; its owner reads it to copy the link, and a dead token is never returned',
  ),
  // The one stored credential an answer carries: to the runtime that
  // connects with it, reading its own list with its own service token.
  'AgentMcpDto.authValue': exempt(
    'GET /agents/:id/mcps answers it to the agent’s own runtime only; a person gets authValueSet (agent.controller.ts)',
  ),
};

interface IDtoProperty {
  key: string;
  file: string;
}

function dtoProperties(): IDtoProperty[] {
  return files(SLICES, (p) => p.endsWith('.dto.ts')).flatMap((file) => {
    const found: IDtoProperty[] = [];
    let cls: string | null = null;
    for (const line of read(file).split('\n')) {
      const declared = line.match(/^export class (\w+)/);
      if (declared) cls = declared[1];
      const prop =
        line.match(/^ {2}(?:readonly )?(\w+)[!?]?:/) ??
        line.match(/^ {2}@Api\w+\(.*\)\s+(\w+)[!?]?:/);
      if (cls && prop && SECRET_SHAPED.test(prop[1])) {
        found.push({ key: `${cls}.${prop[1]}`, file: rel(file) });
      }
    }
    return found;
  });
}

describe('1. every credential-shaped DTO field is filed', () => {
  const props = dtoProperties();

  it('reads the DTOs at all', () => {
    expect(props.length).toBeGreaterThan(30);
    expect(props.map((p) => p.key)).toContain('UpdateLlmCredentialDto.apiKey');
  });

  it('files each one', () => {
    const unfiled = props.filter((p) => !DTO_FILED[p.key]);
    expect(unfiled).toEqual([]);
  });

  it('keeps no filing for a field that is gone', () => {
    const present = new Set(props.map((p) => p.key));
    expect(Object.keys(DTO_FILED).filter((key) => !present.has(key))).toEqual(
      [],
    );
  });
});

describe('2. no answer declares a stored secret', () => {
  it('a field SECRET_FIELDS names is filed with a reason, never as a flag', () => {
    const secretNames = new Set<string>(SECRET_FIELDS);
    const offending = dtoProperties().filter((p) => {
      const field = p.key.split('.')[1];
      if (!secretNames.has(field)) return false;
      const filing = DTO_FILED[p.key];
      return !filing || filing.kind === 'flag';
    });
    expect(offending).toEqual([]);
  });

  it('the answers this ticket changed declare the flag, not the value', () => {
    const keys = new Set(dtoProperties().map((p) => p.key));
    for (const answer of [
      'LlmCredentialDto.apiKey',
      'McpServerDto.authValue',
      'McpServerDto.oauthClientId',
      'TelegramChannelConfigViewDto.botToken',
      'SecretEntryDto.value',
    ]) {
      expect(keys.has(answer)).toBe(false);
    }
    expect(
      read(join(SLICES, 'agent/secret/dtos/secretEntry.dto.ts')),
    ).not.toMatch(/^ {2}value[!?]?:/m);
    expect(
      read(join(SLICES, 'agent/event/dtos/notificationDestination.dto.ts')),
    ).not.toMatch(/^ {2}hint[!?]?:/m);
  });
});

// ── 3: the settings catalogue ────────────────────────────────

/** Catalogued keys whose name looks like a credential and is not one. */
const SETTING_NOT_SECRET: Record<string, string> = {
  'knowledge.chat_credential_id': REF,
  'knowledge.embedding_credential_id': REF,
  'integrations.secret_provider': "'file' or 'aws': where agents keep secrets",
  'integrations.aws_secret_prefix': 'a name prefix in Secrets Manager',
};

describe('3. the settings catalogue', () => {
  it('files every key explicitly as secret or not', () => {
    for (const def of SETTING_CATALOG) {
      expect(typeof def.secret).toBe('boolean');
    }
  });

  it('marks every credential-shaped key secret, unless filed as not one', () => {
    const offending = SETTING_CATALOG.filter(
      (def) =>
        !def.secret &&
        (SECRET_SHAPED.test(def.name) || /_pat$/.test(def.name)) &&
        !SETTING_NOT_SECRET[`${def.group}.${def.name}`],
    ).map((def) => `${def.group}.${def.name}`);
    expect(offending).toEqual([]);
  });

  it('files as secret every key the leak sweep found readable', () => {
    for (const key of [
      'integrations.bridle_api_key',
      'integrations.aws_access_key_id',
      'integrations.aws_secret_access_key',
      'integrations.github_pat',
      'knowledge.api_key',
      'infrastructure.lightrag_api_key',
    ]) {
      const [group, name] = key.split('.');
      expect(
        SETTING_CATALOG.find((d) => d.group === group && d.name === name)
          ?.secret,
      ).toBe(true);
    }
  });

  it('withholds a key the catalogue does not know, and shows a filed one', () => {
    const at = new Date('2026-11-30T00:00:00Z');
    const row = (group: string, name: string, value: unknown) => ({
      id: `${group}.${name}`,
      group,
      name,
      valueType: 'string' as const,
      value,
      updatedAt: at,
    });
    expect(
      settingAsRead(row('integrations', 'anthropic_api_key', 'sk-ant-1')),
    ).toEqual(
      expect.objectContaining({ value: null, secret: true, set: true }),
    );
    expect(settingAsRead(row('leak_sweep', 'token', 'canary-1'))).toEqual(
      expect.objectContaining({ value: null, secret: true, set: true }),
    );
    expect(settingAsRead(row('integrations', 'bridle_api_key', ''))).toEqual(
      expect.objectContaining({ value: null, secret: true, set: false }),
    );
    expect(settingAsRead(row('organization', 'name', 'Acme'))).toEqual(
      expect.objectContaining({ value: 'Acme', secret: false, set: true }),
    );
  });
});

// ── 4: a pod's env ───────────────────────────────────────────

/** Shown env names that look like a credential and are not one. */
const ENV_NOT_SECRET: Record<string, string> = {
  SECRET_PROVIDER: "'file' or 'aws'",
  AWS_SECRET_PREFIX: 'a name prefix in Secrets Manager',
};

describe('4. every env var of a pod is filed', () => {
  const manifest = read(
    join(SLICES, 'workflow/data/agent-workflow.manifest.ts'),
  );
  const body = manifest.slice(
    manifest.indexOf('export function buildAgentEnv'),
  );
  const names = [
    ...body.slice(0, body.indexOf('];')).matchAll(/\{ name: '([A-Z0-9_]+)'/g),
  ].map((m) => m[1]);

  it('reads the env at all', () => {
    expect(names).toContain('LLM_API_KEY');
    expect(names).toContain('MCP_SERVERS_B64');
  });

  it('as shown, withheld or rewritten, exactly once', () => {
    const unfiled = names.filter(
      (name) =>
        name !== 'MCP_SERVERS_B64' &&
        AGENT_ENV_SHOWN.has(name) === AGENT_ENV_WITHHELD.has(name),
    );
    expect(unfiled).toEqual([]);
  });

  it('shows no credential-shaped name unless filed as not one', () => {
    const shown = [...AGENT_ENV_SHOWN].filter(
      (name) =>
        /(TOKEN|SECRET|KEY|PASSWORD)/.test(name) && !ENV_NOT_SECRET[name],
    );
    expect(shown).toEqual([]);
  });
});

// ── 5: routes and tools answer through a presenter ──────────

/** The stores that hold a secret on a row. */
const SECRET_BEARING = [
  'ILlmGateway',
  'IMcpServerGateway',
  'ISettingGateway',
  'ISecretGateway',
  'IAgentChannelGateway',
];

/** What makes a row safe to answer. */
const PRESENTERS =
  /\b(llmAsRead|mcpServerAsRead|settingAsRead|agentChannelAsRead|agentEnvAsRead|writeOnly|manifestAsRead|stripSecrets|summary|isSecretSet)\b/;

/**
 * Statements that pass a secret-bearing gateway's answer on unpresented and
 * are safe, with the reason. Keyed by file and a piece of the line.
 */
const ANSWER_EXEMPT: Record<string, string> = {
  'llm/llm.controller.ts|this.health.check(credential)':
    'the health check answers ok/latency/error; the error is scrubbed (llmHealth.gateway.ts)',
  'mcpServer/mcpServer.controller.ts|this.gateway.delete(id)':
    'a delete answers nothing of the row',
  'llm/llm.controller.ts|this.gateway.delete(id)':
    'a delete answers nothing of the row',
};

function gatewayFields(source: string): string[] {
  return [
    ...source.matchAll(
      new RegExp(
        `(?:private|readonly|public)[\\s\\w]*?\\s(\\w+)\\??:\\s*(?:${SECRET_BEARING.join('|')})\\b`,
        'g',
      ),
    ),
  ].map((m) => m[1]);
}

function unpresentedAnswers(file: string): string[] {
  const source = read(file);
  const fields = gatewayFields(source);
  if (fields.length === 0) return [];
  const direct = new RegExp(`this\\.(?:${fields.join('|')})\\.\\w+\\(`);
  // Variables assigned straight from one of those gateways.
  const assigned = new Set(
    [
      ...source.matchAll(
        new RegExp(
          `(?:const|let)\\s+(\\w+)\\s*=\\s*(?:await\\s+)?this\\.(?:${fields.join('|')})\\.\\w+\\(`,
          'g',
        ),
      ),
    ].map((m) => m[1]),
  );
  const out: string[] = [];
  for (const line of source.split('\n')) {
    const answers = /\breturn\b|\bok\(/.test(line);
    if (!answers || PRESENTERS.test(line)) continue;
    const passesVariable = [...assigned].some((name) =>
      new RegExp(
        `(?:return|ok\\()\\s*(?:await\\s+)?${name}\\b(?![.?\\w])`,
      ).test(line),
    );
    if (!direct.test(line) && !passesVariable) continue;
    const exemption = Object.keys(ANSWER_EXEMPT).find((key) => {
      const [path, piece] = key.split('|');
      return rel(file) === path && line.includes(piece);
    });
    if (!exemption) out.push(`${rel(file)}: ${line.trim()}`);
  }
  return out;
}

describe('5. a route or a tool answers secret-bearing rows through a presenter', () => {
  const sources = files(
    SLICES,
    (p) => p.endsWith('.controller.ts') || p.endsWith('.tool.ts'),
  );

  it('finds the routes and tools that hold such a gateway', () => {
    const holding = sources
      .filter((file) => gatewayFields(read(file)).length > 0)
      .map(rel);
    for (const file of [
      'llm/llm.controller.ts',
      'mcpServer/mcpServer.controller.ts',
      'setting/setting.controller.ts',
      'agent/secret/secret.controller.ts',
      'agent/agentChannel/agentChannel.controller.ts',
    ]) {
      expect(holding).toContain(file);
    }
  });

  it('none passes a row on as the gateway gave it', () => {
    expect(sources.flatMap(unpresentedAnswers)).toEqual([]);
  });

  it('keeps no exemption for a line that is gone', () => {
    const stale = Object.keys(ANSWER_EXEMPT).filter((key) => {
      const [path, piece] = key.split('|');
      return !read(join(SLICES, path)).includes(piece);
    });
    expect(stale).toEqual([]);
  });
});

// ── 6: workspace files (RANCH-8) ─────────────────────────────

/**
 * An agent's stored secrets are kept partly in its workspace: the agent's
 * and each person's secrets, its messaging bot's token, people's browser
 * cookies (`agent/file/domain/secretStorePaths.ts`). The raw `IFileGateway`
 * serves any of them by path. A route or a tool hands paths a caller chose
 * to `WorkspaceFiles` instead, which refuses or skips those files for
 * everybody; holding `IFileGateway` itself is filed here with the fixed
 * paths it touches. Row presenters cannot see file content, so the rule is
 * who holds what, not what a line returns (research R4).
 */
const RAW_FILE_HOLDERS: Record<string, string> = {
  'agent/agent/agent.controller.ts':
    'wipe() of a deleted agent, with the operator’s opt-in; no path from the caller',
  'agent/agent/agentAdmin.tool.ts':
    'wipe() of a deleted agent, as the route; no path from the caller',
  'bridle/bridle.controller.ts':
    'data/sessions/bridle:<channel>.jsonl only, behind requireChannelAccess',
  'usage/usage.controller.ts': 'data/usage.json only',
  'rancher/rancher.tool.ts': 'injected, not called',
};

describe('6. a route or a tool that holds the raw workspace gateway is filed', () => {
  const sources = files(
    SLICES,
    (p) => p.endsWith('.controller.ts') || p.endsWith('.tool.ts'),
  );
  const holdsRaw = (file: string) =>
    /(?:private|readonly|public)[\s\w]*?\s\w+\??:\s*IFileGateway\b/.test(
      read(file),
    );

  it('every holder is filed with what it touches', () => {
    const unfiled = sources
      .filter(holdsRaw)
      .map(rel)
      .filter((file) => !(file in RAW_FILE_HOLDERS));
    expect(unfiled).toEqual([]);
  });

  it('the file slice’s own surfaces hold WorkspaceFiles', () => {
    for (const file of [
      'agent/file/file.controller.ts',
      'agent/file/fileImport.controller.ts',
      'agent/file/file.tool.ts',
    ]) {
      const source = read(join(SLICES, file));
      expect(holdsRaw(join(SLICES, file))).toBe(false);
      expect(source).toMatch(/:\s*WorkspaceFiles\b/);
    }
  });

  it('keeps no filing for a file that no longer holds it', () => {
    const stale = Object.keys(RAW_FILE_HOLDERS).filter(
      (file) => !holdsRaw(join(SLICES, file)),
    );
    expect(stale).toEqual([]);
  });
});

// ── 6, continued: template files (RANCH-79) ──────────────────

/**
 * A template's files are copied to the same paths in the workspace of every
 * agent made from it, so a file a template holds under a secret-store path
 * would become that agent's stored secrets. Two places keep it out, and
 * both are read here so that a new writer or a new copy is noticed:
 *
 *  - every write to a template goes through `ITemplateFileGateway`, whose
 *    writing methods refuse a secret-store path; a route or a tool that
 *    holds the gateway is filed with what it writes;
 *  - the copy from a template into an agent (`seedFromTemplate` at the
 *    first deploy, `resyncFromTemplate` at every restart) skips such paths,
 *    which is the half that protects an installation whose templates
 *    already hold them.
 */
const TEMPLATE_FILE_HOLDERS: Record<string, string> = {
  'agent/templateFile/templateFile.controller.ts':
    'save() and uploadMany(), which refuse a secret-store path; checkUploads() is asked before the wipe of an upload',
  'rancher/rancher.tool.ts':
    'write_template_file goes through save(); the other two tools list and read',
};

/** The text of a method of a class, from its declaration to its closing brace. */
function methodBody(source: string, declaration: string): string {
  const start = source.indexOf(declaration);
  if (start < 0) return '';
  const end = source.indexOf('\n  }\n', start);
  return source.slice(start, end < 0 ? undefined : end);
}

describe('6. template files never reach a secret store', () => {
  const sources = files(
    SLICES,
    (p) => p.endsWith('.controller.ts') || p.endsWith('.tool.ts'),
  );
  const holdsTemplateFiles = (file: string) =>
    /(?:private|readonly|public)[\s\w]*?\s\w+\??:\s*ITemplateFileGateway\b/.test(
      read(file),
    );

  it('every route or tool that holds the template file gateway is filed', () => {
    const holders = sources.filter(holdsTemplateFiles).map(rel);
    expect(holders.sort()).toEqual(Object.keys(TEMPLATE_FILE_HOLDERS).sort());
  });

  it('every write of the gateway refuses a secret-store path first', () => {
    const gateway = read(
      join(SLICES, 'agent/templateFile/data/templateFile.gateway.ts'),
    );
    const refuses = methodBody(gateway, '  private assertNotSecretStore(');
    expect(refuses).toContain('isSecretStorePath(path)');
    expect(refuses).toContain('SECRET_STORE_REFUSAL');

    // The only two methods that send a write.
    expect(gateway.match(/new PutObjectCommand\(/g)).toHaveLength(2);
    const save = methodBody(gateway, '  async save(');
    const uploadMany = methodBody(gateway, '  async uploadMany(');
    const check = methodBody(gateway, '  checkUploads(');
    expect(save).toContain('new PutObjectCommand(');
    expect(uploadMany).toContain('new PutObjectCommand(');
    expect(check).toContain('this.assertNotSecretStore(file.path)');
    // The refusal stands before the write in each.
    expect(save.indexOf('this.assertNotSecretStore(path)')).toBeGreaterThan(-1);
    expect(save.indexOf('this.assertNotSecretStore(path)')).toBeLessThan(
      save.indexOf('new PutObjectCommand('),
    );
    expect(uploadMany.indexOf('this.checkUploads(files)')).toBeGreaterThan(-1);
    expect(uploadMany.indexOf('this.checkUploads(files)')).toBeLessThan(
      uploadMany.indexOf('new PutObjectCommand('),
    );
  });

  it('an upload asks before it wipes', () => {
    const upload = methodBody(
      read(join(SLICES, 'agent/templateFile/templateFile.controller.ts')),
      '  async upload(',
    );
    const asked = upload.indexOf('this.fileGateway.checkUploads(');
    expect(asked).toBeGreaterThan(-1);
    expect(asked).toBeLessThan(upload.indexOf('this.fileGateway.wipe('));
  });

  it('the copy from a template into an agent skips a secret-store path, at the first deploy and at every restart', () => {
    const gateway = read(join(SLICES, 'agent/file/data/file.gateway.ts'));
    for (const copy of [
      '  async seedFromTemplate(',
      '  async resyncFromTemplate(',
    ]) {
      const body = methodBody(gateway, copy);
      const skipped = body.indexOf('if (isSecretStorePath(rel)) continue;');
      expect(skipped).toBeGreaterThan(-1);
      expect(skipped).toBeLessThan(body.indexOf('new CopyObjectCommand('));
    }
    // And nothing else copies an object: these two loops are all of it.
    expect(gateway.match(/new CopyObjectCommand\(/g)).toHaveLength(2);
  });
});

// ── 7: a template's row (RANCH-79) ───────────────────────────

/**
 * A template keeps the manifest it was installed from and the address it
 * came from. Both are somebody else's document: a manifest may spell a
 * credential out, an address may carry what the repository was cloned with.
 * Many routes and tools answer a template, and no presenter stands in each:
 * the row is made safe once, where it becomes an entity. That holds only
 * while the table has one reader and the reader one way out, so both are
 * read here.
 */
const TEMPLATE_DATA = 'agent/template/data/';

describe('7. a template’s row leaves its table through one mapper', () => {
  const TABLE_CALL =
    /\.template\s*\.\s*(?:find\w*|create\w*|update\w*|upsert|delete\w*|count|aggregate|groupBy)\(/g;
  const gateway = read(join(SLICES, TEMPLATE_DATA, 'template.gateway.ts'));
  const mapper = read(join(SLICES, TEMPLATE_DATA, 'template.mapper.ts'));

  it('only the template gateway reaches the table', () => {
    const others = files(
      SLICES,
      (p) => p.endsWith('.ts') && !p.endsWith('.spec.ts'),
    )
      .filter((file) => !rel(file).startsWith(TEMPLATE_DATA))
      .filter((file) => {
        const source = read(file);
        return (
          (source.match(TABLE_CALL) ?? []).length > 0 ||
          // A query of another table that brings whole template rows along.
          (/[/\\]data[/\\]/.test(file) &&
            /\btemplate:\s*(?:true|\{)/.test(source))
        );
      })
      .map(rel);
    expect(others).toEqual([]);
  });

  it('every row the gateway returns has passed the mapper', () => {
    const startPass = methodBody(gateway, '  async findHoldingCredential(');
    expect(startPass).not.toBe('');
    const answering = gateway.replace(startPass, '');
    const rows = answering.match(
      /\.template\s*\.\s*(?:find\w*|create\w*|update\w*|upsert)\(/g,
    );
    const mapped = answering.match(/this\.mapper\.toEntity\(/g);
    expect(rows?.length).toBeGreaterThan(0);
    expect(mapped).toHaveLength(rows?.length ?? -1);
    // The one method that reads the columns as stored answers ids and names.
    expect(startPass).toContain('Promise<{ id: string; name: string }[]>');
    expect(startPass).not.toContain('toEntity(');
    expect(startPass.match(/\.map\(\(record\) => \(([^)]*)\)\)/)?.[1]).toBe(
      '{ id: record.id, name: record.name }',
    );
  });

  it('the mapper answers the manifest and the address in their read form, and nothing else of them', () => {
    const toEntity = methodBody(mapper, '  toEntity(');
    expect(toEntity).toContain(
      'manifestJson: this.manifestAsStored(record.manifestJson)',
    );
    expect(toEntity).toContain('sourceUrl: sourceUrlAsRead(record.sourceUrl)');
    expect(methodBody(mapper, '  manifestAsStored(')).toContain(
      'return manifestAsRead(manifest);',
    );
    expect(mapper.match(/record\.manifestJson/g)).toHaveLength(1);
    expect(mapper.match(/record\.sourceUrl/g)).toHaveLength(1);
  });

  it('a row is written in the same form: nothing is kept that a read withholds', () => {
    const toCreate = methodBody(mapper, '  toCreate(');
    expect(toCreate).toContain('sourceUrl: sourceUrlAsRead(data.sourceUrl)');
    expect(toCreate).toMatch(
      /manifestJson: manifestAsRead\(\s*data\.manifestJson/,
    );
    const update = methodBody(gateway, '  async update(');
    expect(update).toContain('sourceUrl: sourceUrlAsRead(data.sourceUrl)');
    expect(update).toMatch(/manifestAsRead\(\s*data\.manifestJson/);
    // And no other use of either column, but the start pass that reads them
    // to name a template and returns neither.
    const startPass = methodBody(gateway, '  async findHoldingCredential(');
    expect(startPass).not.toMatch(/\.(?:update|create|upsert)\w*\(/);
    const elsewhere = gateway.replace(update, '').replace(startPass, '');
    expect(elsewhere).not.toMatch(/\b(?:manifestJson|sourceUrl)\b/);
  });
});

// ── The helpers ──────────────────────────────────────────────

describe('the write-only helpers', () => {
  it('writeOnly replaces each secret field by whether it is set', () => {
    expect(
      writeOnly({ id: 'a', apiKey: 'sk-1', authValue: '' }, [
        'apiKey',
        'authValue',
      ]),
    ).toEqual({ id: 'a', apiKeySet: true, authValueSet: false });
  });

  it('secretWrite: omitted or empty keeps, null clears, a value replaces', () => {
    expect(secretWrite(undefined)).toEqual({ kind: 'keep' });
    expect(secretWrite('')).toEqual({ kind: 'keep' });
    expect(secretWrite(null)).toEqual({ kind: 'clear' });
    expect(secretWrite('new')).toEqual({ kind: 'replace', value: 'new' });
    expect(keepUnlessGiven({ label: 'x', apiKey: '' }, ['apiKey'])).toEqual({
      label: 'x',
    });
    expect(
      keepUnlessGiven({ authValue: null as string | null }, ['authValue']),
    ).toEqual({ authValue: null });
  });

  it('envAsRead is default-deny', () => {
    expect(
      envAsRead(
        [
          { name: 'LOG_LEVEL', value: 'info' },
          { name: 'SOMETHING_NEW', value: 'x' },
        ],
        new Set(['LOG_LEVEL']),
      ),
    ).toEqual([
      { name: 'LOG_LEVEL', value: 'info', withheld: false },
      { name: 'SOMETHING_NEW', value: null, withheld: true },
    ]);
  });

  it('runtimeServersAsRead keeps the address and drops every credential', () => {
    const encoded = Buffer.from(
      JSON.stringify([
        {
          id: 'mcp-1',
          name: 'Tools',
          url: 'https://tools.example/mcp',
          transport: 'sse',
          authType: 'bearer',
          authValue: 'canary-server-key',
          headers: { 'X-Key': 'canary-header' },
          enabled: true,
        },
      ]),
    ).toString('base64');
    const shown = Buffer.from(
      runtimeServersAsRead(encoded)!,
      'base64',
    ).toString('utf8');
    expect(shown).not.toContain('canary');
    expect(JSON.parse(shown)).toEqual([
      {
        id: 'mcp-1',
        name: 'Tools',
        transport: 'sse',
        url: 'https://tools.example/mcp',
        authType: 'bearer',
        enabled: true,
        authValueSet: true,
      },
    ]);
    expect(runtimeServersAsRead('not json')).toBeNull();
  });

  it('scrubSecrets removes the value and anything shaped like a key', () => {
    expect(
      scrubSecrets(
        'Incorrect API key provided: sk-proj-abc1****wxyz. Sent canary-xyz-123.',
        ['canary-xyz-123'],
      ),
    ).toBe('Incorrect API key provided: [withheld]. Sent [withheld].');
  });

  it('stripSecretsDeep leaves out a secret at any depth', () => {
    expect(
      stripSecretsDeep({ a: [{ token: 't', keep: 1 }], password: 'p' }),
    ).toEqual({ a: [{ keep: 1 }] });
  });
});
