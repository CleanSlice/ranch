import { existsSync, readdirSync, readFileSync, statSync } from 'fs';
import { readFile, rename, writeFile } from 'fs/promises';
import { join } from 'path';
import type {
  IPaddockJudgeCredential,
  IPaddockRunnerInput,
} from '../domain/paddockRunner';
import type { IPaddockScenarioSetup } from '../../scenario/domain';

// ── What an evaluation runs with (CLEAN-281) ──────────────────────────
//
// An evaluation boots the agent under test IN the paddock CLI process,
// on the API's own host: the same filesystem, the same network, the same
// user as the API. Until CLEAN-281 that process was handed the API's whole
// environment (database URL, JWT secret, hub key, storage keys, every
// vendor key), its sender `eval-user` was a runtime admin, and the runtime's
// tools that run a command, read or write a file, or fetch a URL (a
// `file://` URL included) were open to the turn. An Admin who wrote a
// scenario could ask for the API's secrets and get them back in the report.
//
// So, three walls, each of which holds on its own:
//
// 1. The environment is BUILT from the list below, never copied from the
//    API's and pruned. A key that is not on the list does not reach the
//    child, whatever the API's environment holds.
// 2. The sender is an ordinary sender: no admin ids are set, `RANCH_ADMIN`
//    is not set, and a scenario's `setup.env` cannot set them either.
// 3. Every runtime tool that reaches past the conversation (a process, a
//    file, a URL, a browser, a secret, another agent) is blocked in paddock's
//    wrapper, and so is every tool the runtime has that is not on the short
//    list of tools known to stay inside the turn: the block is an allowlist
//    in effect, though paddock only takes a list of tools to block.
//
// What this still is not is a sandbox: the child shares the API's host. A
// run that needs the runtime's admin tools needs its own pod, as a deployed
// agent has (see docs/agent-tools.md, "Paddock runs on the API host").

/** The platform variables a Bun process needs to start and resolve `bun`. */
const PLATFORM_ENV_KEYS = [
  'PATH',
  'HOME',
  'LANG',
  'LC_ALL',
  'LC_CTYPE',
  'TZ',
  'TMPDIR',
  'TMP',
  'TEMP',
  // Windows, for a developer's machine: Bun cannot open a socket without
  // SYSTEMROOT, nor find `bun.exe` without PATHEXT.
  'SYSTEMROOT',
  'WINDIR',
  'COMSPEC',
  'PATHEXT',
  'USERPROFILE',
  'APPDATA',
  'LOCALAPPDATA',
] as const;

/** The model credentials and choices paddock reads, and nothing else. */
const MODEL_ENV_KEYS = [
  'CLAUDE_CODE_OAUTH_TOKEN',
  'ANTHROPIC_API_KEY',
  'OPENAI_API_KEY',
  'GEMINI_API_KEY',
  'EVAL_CLAUDE_JUDGE_MODEL',
  'EVAL_OPENAI_JUDGE_MODEL',
  'EVAL_GEMINI_JUDGE_MODEL',
  'EVAL_LLM_MODEL',
] as const;

/** The evaluation's own endpoint and a token that authenticates nowhere. */
const SANDBOX_ENV_KEYS = ['RANCH_API_URL', 'RANCH_API_TOKEN'] as const;

/**
 * Every key the environment of an evaluation can hold. `buildPaddockEnv`
 * returns a subset of it and never anything else; its spec fails the day it
 * does.
 */
export const PADDOCK_ENV_KEYS: readonly string[] = [
  ...PLATFORM_ENV_KEYS,
  ...MODEL_ENV_KEYS,
  ...SANDBOX_ENV_KEYS,
];

/**
 * What `RANCH_API_TOKEN` is in an evaluation, always. It is substituted into
 * the Ranch MCP server's bearer and is not a token: nothing an evaluated
 * agent does with it reaches a real route or tool. The API's own
 * `RANCH_API_TOKEN`, if its environment has one, is never passed on.
 */
export const PADDOCK_SANDBOX_TOKEN = 'eval-sandbox-token';

/** Reads `key` from `source`, case-insensitively on Windows. */
function platformValue(
  source: NodeJS.ProcessEnv,
  key: string,
): string | undefined {
  const direct = source[key];
  if (typeof direct === 'string') return direct;
  if (process.platform !== 'win32') return undefined;
  const found = Object.keys(source).find((k) => k.toUpperCase() === key);
  const value = found ? source[found] : undefined;
  return typeof value === 'string' ? value : undefined;
}

function providerOf(credential: IPaddockJudgeCredential): string {
  return credential.provider.toLowerCase();
}

/**
 * The environment of one evaluation, built from `PADDOCK_ENV_KEYS`:
 *
 * - the platform variables a process needs (a path, a home, a temp dir);
 * - the judges' credentials, the first of each provider, and their models;
 * - the agent's own credential, resolved from `Agent.llmCredentialId` as a
 *   deploy resolves it, which takes the Claude slot over from a judge so
 *   the agent does not spend the judges' budget;
 * - the address of the API and the sandbox token.
 *
 * Nothing of the API's environment is read but the platform variables,
 * `RANCH_API_URL` and `PORT`. No admin ids, no `RANCH_ADMIN`: the sender is
 * an ordinary sender (CLEAN-281).
 */
export function buildPaddockEnv(
  input: Pick<IPaddockRunnerInput, 'judges' | 'agentLlm'>,
  source: NodeJS.ProcessEnv = process.env,
): Record<string, string> {
  const env: Record<string, string> = {};
  for (const key of PLATFORM_ENV_KEYS) {
    const value = platformValue(source, key);
    if (value !== undefined) env[key] = value;
  }

  const setOnce = (key: string, value: string | undefined): void => {
    if (value && env[key] === undefined) env[key] = value;
  };
  for (const judge of input.judges) {
    const provider = providerOf(judge);
    if (provider === 'claude' || provider === 'anthropic') {
      setOnce('CLAUDE_CODE_OAUTH_TOKEN', judge.apiKey);
      setOnce('ANTHROPIC_API_KEY', judge.apiKey);
      setOnce('EVAL_CLAUDE_JUDGE_MODEL', judge.model);
    } else if (provider === 'openai') {
      setOnce('OPENAI_API_KEY', judge.apiKey);
      setOnce('EVAL_OPENAI_JUDGE_MODEL', judge.model);
    } else if (provider === 'gemini' || provider === 'google') {
      setOnce('GEMINI_API_KEY', judge.apiKey);
      setOnce('EVAL_GEMINI_JUDGE_MODEL', judge.model);
    }
  }

  const agentLlm = input.agentLlm;
  if (agentLlm) {
    const provider = providerOf(agentLlm);
    if (agentLlm.model) env.EVAL_LLM_MODEL = agentLlm.model;
    if (agentLlm.apiKey) {
      if (provider === 'claude' || provider === 'anthropic') {
        env.CLAUDE_CODE_OAUTH_TOKEN = agentLlm.apiKey;
        env.ANTHROPIC_API_KEY = agentLlm.apiKey;
      } else if (provider === 'openai') {
        env.OPENAI_API_KEY = agentLlm.apiKey;
      } else if (provider === 'gemini' || provider === 'google') {
        env.GEMINI_API_KEY = agentLlm.apiKey;
      }
    }
  }

  env.RANCH_API_URL =
    source.RANCH_API_URL || `http://localhost:${source.PORT || '3333'}`;
  env.RANCH_API_TOKEN = PADDOCK_SANDBOX_TOKEN;
  return env;
}

// ── A scenario's setup ─────────────────────────────────────────────────

/** Prefixes of variables that decide standing, credentials or the process. */
const RESERVED_ENV_PREFIX =
  /^(RANCH|BRIDLE|TELEGRAM|AWS|S3|ANTHROPIC|OPENAI|GEMINI|GOOGLE|CLAUDE|EVAL|LLM|NODE|BUN|NPM|LD|DYLD|GIT|SSH|PLAYWRIGHT|BROWSER|SECRET|DATABASE|JWT|SENTRY|PADDOCK)_/;

/** Suffixes of variables that carry a credential, an address or a role. */
const RESERVED_ENV_SUFFIX =
  /(PROXY|_KEY|_TOKEN|_SECRET|_PASSWORD|_URL|_URI|_DSN|_IDS|_ADMIN|_HOST)$/;

/**
 * Whether a scenario may set `key` in the agent's environment. paddock
 * applies `setup.env` to the process the agent runs in, after the runner
 * built it and before the runtime starts, so an unfiltered key could undo
 * the walls above: `TELEGRAM_BOT_ADMIN_IDS=eval-user` or `BRIDLE_URL` make
 * the sender an admin again, `HTTPS_PROXY` or `ANTHROPIC_BASE_URL` send the
 * model credential somewhere else. A scenario sets plain configuration in
 * upper case, and none of those.
 */
export function scenarioMaySetEnv(key: string): boolean {
  if (!/^[A-Z][A-Z0-9_]*$/.test(key)) return false;
  if (PADDOCK_ENV_KEYS.includes(key)) return false;
  if (RESERVED_ENV_PREFIX.test(key)) return false;
  if (RESERVED_ENV_SUFFIX.test(key)) return false;
  return true;
}

/**
 * Whether a scenario may write a file at `path`. paddock writes
 * `setup.files` relative to the agent's temporary directory with a plain
 * `join`, so `..` or an absolute path would write anywhere the API's user
 * can: the runtime's source, its `.paddock/config.json`, the API's own code.
 */
export function scenarioMayWriteFile(path: string): boolean {
  if (!/^[\w.-]+(\/[\w.-]+)*$/.test(path)) return false;
  return !path
    .split('/')
    .some((segment) => segment === '..' || segment === '.');
}

/**
 * A scenario's setup with what it may not set left out, and the keys and
 * paths left out, for the run's log.
 */
export function sanitizeScenarioSetup(setup: IPaddockScenarioSetup | null): {
  setup: IPaddockScenarioSetup | null;
  dropped: string[];
} {
  if (!setup) return { setup: null, dropped: [] };
  const dropped: string[] = [];
  const out: IPaddockScenarioSetup = {};
  if (setup.files) {
    const files: Record<string, string> = {};
    for (const [path, content] of Object.entries(setup.files)) {
      if (scenarioMayWriteFile(path)) files[path] = content;
      else dropped.push(`file ${JSON.stringify(path)}`);
    }
    if (Object.keys(files).length > 0) out.files = files;
  }
  if (setup.env) {
    const env: Record<string, string> = {};
    for (const [key, value] of Object.entries(setup.env)) {
      if (scenarioMaySetEnv(key)) env[key] = value;
      else dropped.push(`env ${JSON.stringify(key)}`);
    }
    if (Object.keys(env).length > 0) out.env = env;
  }
  if (setup.tools && setup.tools.length > 0) out.tools = setup.tools;
  return { setup: Object.keys(out).length > 0 ? out : null, dropped };
}

// ── The runtime's tools ────────────────────────────────────────────────

/**
 * The runtime tools an evaluation may call: they act on the conversation
 * and the agent's own temporary directory, and reach no process, no file
 * outside it, no URL a turn chooses and no secret. `web_search` asks one
 * fixed search service. Every other tool the runtime has is blocked.
 */
export const PADDOCK_ALLOWED_TOOLS: readonly string[] = [
  'message',
  'web_search',
  'skill_load',
  'tool_describe',
  'render_form',
  'agent_status',
  'session_list',
];

/**
 * Blocked whether or not the runtime's source can be read: paddock's own
 * defaults, and every tool known to run a command, touch a file, fetch a
 * URL (Bun's `fetch` reads `file://`), drive a browser, read a secret or
 * reach another agent. `process_exec` is named: paddock's default names
 * `process`, which no runtime tool is called.
 */
export const PADDOCK_ALWAYS_BLOCKED_TOOLS: readonly string[] = [
  'exec',
  'process',
  'process_exec',
  'shutdown',
  'spawn_agent',
  'gcloud_exec',
  'kubectl_exec',
  'telegram_send',
  'tts',
  'file',
  'unzip',
  'http',
  'web_fetch',
  'browser',
  'browser_play',
  'browser_screenshot',
  'browser_login',
  'browser_login_done',
  'image_analyze',
  'pdf_analyze',
  'delegate_task',
  'secret_get',
  'secret_set',
  'secret_list',
  'secret_delete',
  'session_secrets',
  'session_request_login',
  'skill_write',
  'skill_delete',
  'cron_add',
  'cron_remove',
  'cron_disable',
  'channel_telegram_set',
  'channel_remove',
  'approve_user',
  'set_access_strategy',
  'memory_save',
  'resource_status',
];

/** Where the runtime keeps its tools, in its current and its earlier layout. */
const RUNTIME_TOOL_DIRS = [
  'src/slices/agent/tool/data/repositories',
  'src/slices/setup/tool/data/repositories',
];

function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) out.push(...sourceFiles(path));
    else if (entry.endsWith('.ts') && !entry.endsWith('.spec.ts'))
      out.push(path);
  }
  return out;
}

/**
 * The names of the tools the runtime at `runtimeRoot` has, read from the
 * source paddock will import (`name: "exec"`). A name read that is not a
 * tool's only adds a needless entry to the block list.
 */
export function discoverRuntimeTools(runtimeRoot: string): string[] {
  const names = new Set<string>();
  for (const dir of RUNTIME_TOOL_DIRS) {
    const full = join(runtimeRoot, dir);
    if (!existsSync(full)) continue;
    for (const file of sourceFiles(full)) {
      const text = readFileSync(file, 'utf-8');
      for (const match of text.matchAll(
        /\bname:\s*["'`]([a-z][a-z0-9_]*)["'`]/g,
      ))
        names.add(match[1]);
    }
  }
  return [...names];
}

/**
 * The tools an evaluation against `runtimeRoot` blocks: every tool the
 * runtime has that is not allowed, and the ones always blocked. Throws when
 * the runtime's tools cannot be read: a run whose tools are not known is
 * not started.
 */
export function paddockBlockedTools(runtimeRoot: string): string[] {
  const discovered = discoverRuntimeTools(runtimeRoot);
  if (discovered.length === 0) {
    throw new Error(
      `Cannot read the runtime's tools under ${runtimeRoot}; an evaluation is not started without its tools blocked.`,
    );
  }
  const blocked = new Set(PADDOCK_ALWAYS_BLOCKED_TOOLS);
  for (const name of discovered) {
    if (!PADDOCK_ALLOWED_TOOLS.includes(name)) blocked.add(name);
  }
  return [...blocked].sort();
}

/**
 * Writes the block list into `<runtimeRoot>/.paddock/config.json`, the one
 * place paddock reads it from (it has no flag for it), keeping the file's
 * other settings and any tool it already blocks. Written before every run
 * and read back: a run whose block list did not land is not started.
 */
export async function writePaddockToolPolicy(
  runtimeRoot: string,
): Promise<string[]> {
  const blocked = paddockBlockedTools(runtimeRoot);
  const configPath = join(runtimeRoot, '.paddock', 'config.json');
  let config: Record<string, unknown> = {};
  try {
    const parsed: unknown = JSON.parse(await readFile(configPath, 'utf-8'));
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed))
      config = parsed as Record<string, unknown>;
  } catch {
    // absent or unreadable: written afresh
  }
  const already = Array.isArray(config.blockedTools)
    ? config.blockedTools.filter((t): t is string => typeof t === 'string')
    : [];
  const merged = [...new Set([...already, ...blocked])].sort();
  const next = { ...config, blockedTools: merged };
  const tmpPath = `${configPath}.${process.pid}.${Date.now()}.tmp`;
  await writeFile(tmpPath, JSON.stringify(next, null, 2) + '\n', 'utf-8');
  await rename(tmpPath, configPath);

  const written = JSON.parse(await readFile(configPath, 'utf-8')) as {
    blockedTools?: unknown;
  };
  const landed = new Set(
    Array.isArray(written.blockedTools) ? written.blockedTools : [],
  );
  const missing = blocked.filter((t) => !landed.has(t));
  if (missing.length > 0) {
    throw new Error(
      `The evaluation's tool block list did not land in ${configPath} (missing: ${missing.join(', ')}).`,
    );
  }
  return blocked;
}
