import { EventEmitter } from 'events';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { spawn } from 'child_process';
import { BunCliPaddockRunner } from './paddockRunner';
import {
  PADDOCK_ALLOWED_TOOLS,
  PADDOCK_ENV_KEYS,
  PADDOCK_SANDBOX_TOKEN,
  buildPaddockEnv,
  paddockBlockedTools,
  sanitizeScenarioSetup,
  scenarioMaySetEnv,
  scenarioMayWriteFile,
} from './paddockSandbox';
import type { IPaddockRunnerInput } from '../domain/paddockRunner';
import type { IPaddockScenarioData } from '../../scenario/domain';

jest.mock('child_process', () => {
  const actual =
    jest.requireActual<typeof import('child_process')>('child_process');
  return { ...actual, spawn: jest.fn() };
});

/**
 * What an evaluation's process runs with (CLEAN-281).
 *
 * The agent under test is booted inside the paddock CLI, on the API's host.
 * Its environment used to be the API's whole `process.env` with the sender
 * made a runtime admin, and the runtime's shell, file and URL tools were
 * open to the turn: a scenario an Admin wrote could read every secret of
 * the API. These specs go through the real runner, with the process
 * boundary (`spawn`) replaced, and read what would have been started.
 */

/** Synthetic values of the API's secrets: none may reach the child. */
const API_SECRETS: Record<string, string> = {
  DATABASE_URL: 'postgres://MARKER-281-db@host/ranch',
  JWT_SECRET: 'MARKER-281-jwt',
  BRIDLE_API_KEY: 'MARKER-281-hub',
  BRIDLE_URL: 'http://MARKER-281-bridle',
  AWS_ACCESS_KEY_ID: 'MARKER-281-aws-id',
  AWS_SECRET_ACCESS_KEY: 'MARKER-281-aws-secret',
  S3_BUCKET: 'MARKER-281-bucket',
  BROWSER_POOL_TOKEN: 'MARKER-281-browser',
  SENTRY_DSN: 'https://MARKER-281-sentry@example.invalid/1',
  ANTHROPIC_API_KEY: 'MARKER-281-api-own-anthropic',
  CLAUDE_CODE_OAUTH_TOKEN: 'MARKER-281-api-own-oauth',
  OPENAI_API_KEY: 'MARKER-281-api-own-openai',
  GEMINI_API_KEY: 'MARKER-281-api-own-gemini',
  TELEGRAM_BOT_ADMIN_IDS: 'MARKER-281-admin',
  RANCH_API_TOKEN: 'MARKER-281-ranch-token',
  RANCH_ADMIN: 'MARKER-281-ranch-admin',
  EVAL_LLM_MODEL: 'MARKER-281-model',
  NODE_OPTIONS: '--require MARKER-281-preload',
};

const spawnMock = spawn as unknown as jest.Mock;

type Spawned = {
  command: string;
  args: string[];
  env: Record<string, string>;
  cwd: string;
  yaml: Record<string, string>;
  config: { blockedTools: string[]; scenarioCount?: number };
};

function scenario(
  id: string,
  setup: IPaddockScenarioData['setup'] = null,
): IPaddockScenarioData {
  return {
    id,
    templateId: null,
    agentId: 'agent-1',
    category: 'conversation',
    difficulty: 'easy',
    name: `scenario ${id}`,
    description: 'says hello',
    expectedBehavior: 'answers politely',
    messages: [{ text: 'hello', from: 'eval-user' }],
    successCriteria: [
      { dimension: 'correctness', description: 'answers', weight: 1 },
    ],
    setup,
    createdAt: new Date(0),
    updatedAt: new Date(0),
  };
}

function writeTool(root: string, file: string, name: string): void {
  const dir = join(root, 'src/slices/agent/tool/data/repositories', file);
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, `${name}.repository.ts`),
    `export const T = {\n  name: "${name}",\n  description: "x",\n}\n`,
  );
}

describe('BunCliPaddockRunner — what an evaluation runs with (CLEAN-281)', () => {
  let root: string;
  let savedEnv: NodeJS.ProcessEnv;
  let spawned: Spawned[];

  beforeEach(() => {
    savedEnv = { ...process.env };
    root = mkdtempSync(join(tmpdir(), 'paddock-281-'));
    mkdirSync(join(root, 'src'), { recursive: true });
    writeFileSync(join(root, 'src/runtime.ts'), 'export {}\n');
    for (const [dir, name] of [
      ['exec', 'exec'],
      ['exec', 'process_exec'],
      ['file', 'file'],
      ['http', 'http'],
      ['message', 'message'],
      ['websearch', 'web_search'],
      // A tool the runtime gains later, that nobody has looked at yet.
      ['future', 'future_shell'],
    ])
      writeTool(root, dir, name);
    mkdirSync(join(root, '.paddock'), { recursive: true });
    writeFileSync(
      join(root, '.paddock/config.json'),
      JSON.stringify({ scenarioCount: 39, blockedTools: ['tts'] }),
    );

    Object.assign(process.env, API_SECRETS, {
      PADDOCK_RUNTIME_ROOT: root,
      PORT: '3399',
    });
    delete process.env.RANCH_API_URL;

    spawned = [];
    spawnMock.mockReset();
    spawnMock.mockImplementation(
      (
        command: string,
        args: string[],
        opts: { env: Record<string, string>; cwd: string },
      ) => {
        const scenariosRoot = join(root, '.paddock/scenarios');
        const yaml: Record<string, string> = {};
        for (const ns of readdirSync(scenariosRoot)) {
          for (const f of readdirSync(join(scenariosRoot, ns)))
            yaml[f] = readFileSync(join(scenariosRoot, ns, f), 'utf-8');
        }
        const config = JSON.parse(
          readFileSync(join(root, '.paddock/config.json'), 'utf-8'),
        ) as Spawned['config'];
        spawned.push({
          command,
          args,
          env: opts.env,
          cwd: opts.cwd,
          yaml,
          config,
        });

        const ids = String(args[args.indexOf('--scenarios') + 1]).split(',');
        const reports = join(root, '.paddock/reports');
        // One name for both files: the runner finds the .md next to the .json.
        const stamp = `eval-${Date.now()}`;
        writeFileSync(
          join(reports, `${stamp}.json`),
          JSON.stringify({
            passRate: 1,
            results: ids.map((id) => ({
              id,
              verdict: 'pass',
              score: 1,
              agreement: 1,
            })),
          }),
        );
        writeFileSync(join(reports, `${stamp}.md`), '# report\n');
        // The runner keeps only reports written after it started. A real CLI
        // writes its report seconds later; this fake one writes it in the
        // same millisecond, and on Linux a file's mtime comes from the
        // kernel's coarse clock, a few milliseconds behind Date.now(), so the
        // report could look older than the run (RANCH-78). Date it a second
        // ahead, as a real run would be.
        const written = (Date.now() + 1000) / 1000;
        for (const ext of ['json', 'md']) {
          utimesSync(join(reports, `${stamp}.${ext}`), written, written);
        }

        const proc = Object.assign(new EventEmitter(), {
          stdout: new EventEmitter(),
          stderr: new EventEmitter(),
          kill: jest.fn(),
          killed: false,
          pid: 4242,
        });
        setImmediate(() => {
          proc.stdout.emit('data', '[paddock] running scenario 1/1: s1\n');
          proc.emit('close', 0);
        });
        return proc;
      },
    );
  });

  afterEach(() => {
    process.env = savedEnv;
    rmSync(root, { recursive: true, force: true });
    jest.restoreAllMocks();
  });

  function runner(): BunCliPaddockRunner {
    const made = new BunCliPaddockRunner();
    jest
      .spyOn(
        made as unknown as { resolvePaddockCli(): string | null },
        'resolvePaddockCli',
      )
      .mockReturnValue('/fake/paddock/cli.js');
    return made;
  }

  function input(
    scenarios: IPaddockScenarioData[] = [scenario('s1')],
  ): IPaddockRunnerInput {
    return {
      evaluationId: 'evaluation-1',
      agentId: 'agent-1',
      agentDir: join(root, 'agent'),
      scenarios,
      judges: [
        {
          provider: 'anthropic',
          model: 'judge-claude',
          apiKey: 'judge-claude-key',
        },
        { provider: 'openai', model: 'judge-gpt', apiKey: 'judge-openai-key' },
      ],
      agentLlm: {
        provider: 'claude',
        model: 'agent-model',
        apiKey: 'agent-key',
      },
      config: {
        credentialIds: [],
        threshold: 0.8,
        maxLlmCalls: 10,
        maxTimeMs: 60000,
      },
    };
  }

  it('an ordinary scenario runs, and its result comes back', async () => {
    const made = runner();
    const out = await made.run(input());
    expect(spawned).toHaveLength(1);
    expect(spawned[0].command).toBe('bun');
    expect(spawned[0].cwd).toBe(root);
    expect(out.passCount).toBe(1);
    expect(out.results.map((r) => r.scenarioId)).toEqual(['s1']);
  });

  it('the environment holds only keys of the allowlist', async () => {
    await runner().run(input());
    const keys = Object.keys(spawned[0].env);
    const outside = keys.filter((k) => !PADDOCK_ENV_KEYS.includes(k));
    expect(outside).toEqual([]);
  });

  it("none of the API's secrets reaches the child, under any key", async () => {
    await runner().run(input());
    const env = spawned[0].env;
    const leaked = Object.entries(env).filter(([, v]) =>
      v.includes('MARKER-281'),
    );
    expect(leaked).toEqual([]);
    for (const key of [
      'DATABASE_URL',
      'JWT_SECRET',
      'BRIDLE_API_KEY',
      'BRIDLE_URL',
      'AWS_SECRET_ACCESS_KEY',
      'S3_BUCKET',
      'NODE_OPTIONS',
    ])
      expect(env[key]).toBeUndefined();
  });

  it('the sender is an ordinary sender: no admin ids, no RANCH_ADMIN, a sandbox token', async () => {
    await runner().run(input());
    const env = spawned[0].env;
    expect(env.TELEGRAM_BOT_ADMIN_IDS).toBeUndefined();
    expect(env.RANCH_ADMIN).toBeUndefined();
    expect(env.RANCH_API_TOKEN).toBe(PADDOCK_SANDBOX_TOKEN);
    expect(env.RANCH_API_URL).toBe('http://localhost:3399');
  });

  it("the model credentials are the judges' and the agent's own, never the API's", async () => {
    await runner().run(input());
    const env = spawned[0].env;
    expect(env.ANTHROPIC_API_KEY).toBe('agent-key');
    expect(env.CLAUDE_CODE_OAUTH_TOKEN).toBe('agent-key');
    expect(env.EVAL_LLM_MODEL).toBe('agent-model');
    expect(env.OPENAI_API_KEY).toBe('judge-openai-key');
    expect(env.EVAL_OPENAI_JUDGE_MODEL).toBe('judge-gpt');
    expect(env.GEMINI_API_KEY).toBeUndefined();
  });

  it('every runtime tool that is not allowed is blocked before the child starts, a new one included', async () => {
    await runner().run(input());
    const blocked = spawned[0].config.blockedTools;
    for (const tool of [
      'exec',
      'process_exec',
      'file',
      'http',
      'web_fetch',
      'browser_play',
      'future_shell',
      'tts',
    ])
      expect(blocked).toContain(tool);
    for (const tool of PADDOCK_ALLOWED_TOOLS)
      expect(blocked).not.toContain(tool);
    // The file's other settings are kept.
    expect(spawned[0].config.scenarioCount).toBe(39);
  });

  it("a scenario's setup cannot make the sender an admin, redirect a credential, or write outside the agent", async () => {
    const made = runner();
    await made.run(
      input([
        scenario('s1', {
          env: {
            TELEGRAM_BOT_ADMIN_IDS: 'eval-user',
            BRIDLE_URL: 'http://hub',
            HTTPS_PROXY: 'http://elsewhere',
            ANTHROPIC_BASE_URL: 'http://elsewhere',
            'X: 1\n  injected': 'y',
            FEATURE_FLAG: 'on',
          },
          files: {
            '../../usr/src/app/runtime/.paddock/config.json': '{}',
            '/etc/passwd': 'x',
            'notes.md': 'kept',
          },
        }),
      ]),
    );
    const yaml = Object.values(spawned[0].yaml).join('\n');
    expect(yaml).toContain('"FEATURE_FLAG": "on"');
    expect(yaml).toContain('"notes.md": "kept"');
    for (const gone of [
      'TELEGRAM_BOT_ADMIN_IDS',
      'BRIDLE_URL',
      'HTTPS_PROXY',
      'ANTHROPIC_BASE_URL',
      'injected',
      '..',
      '/etc/passwd',
    ])
      expect(yaml).not.toContain(gone);
    const log = made.getLogs('evaluation-1').join('\n');
    expect(log).toContain('TELEGRAM_BOT_ADMIN_IDS');
    expect(log).toContain('/etc/passwd');
  });

  it("a run whose runtime's tools cannot be read is not started", async () => {
    rmSync(join(root, 'src/slices'), { recursive: true, force: true });
    await expect(runner().run(input())).rejects.toThrow(
      /Evaluation not started/,
    );
    expect(spawnMock).not.toHaveBeenCalled();
  });
});

describe('buildPaddockEnv', () => {
  it('returns no key outside the allowlist, whatever the source holds', () => {
    const source: NodeJS.ProcessEnv = { ...process.env, ...API_SECRETS };
    for (let i = 0; i < 50; i += 1) source[`RANDOM_${i}_SECRET`] = `v${i}`;
    for (const providers of [
      [],
      ['claude'],
      ['openai', 'gemini'],
      ['google', 'anthropic', 'openai'],
    ]) {
      const env = buildPaddockEnv(
        {
          judges: providers.map((p) => ({
            provider: p,
            model: `${p}-m`,
            apiKey: `${p}-k`,
          })),
          agentLlm: providers[0]
            ? { provider: providers[0], model: 'm', apiKey: 'k' }
            : undefined,
        },
        source,
      );
      expect(
        Object.keys(env).filter((k) => !PADDOCK_ENV_KEYS.includes(k)),
      ).toEqual([]);
      expect(Object.values(env).some((v) => v.includes('MARKER-281'))).toBe(
        false,
      );
    }
  });
});

describe('what a scenario may set', () => {
  it.each([
    ['FEATURE_FLAG', true],
    ['GREETING', true],
    ['TELEGRAM_BOT_ADMIN_IDS', false],
    ['BRIDLE_URL', false],
    ['RANCH_ADMIN', false],
    ['RANCH_API_TOKEN', false],
    ['ANTHROPIC_BASE_URL', false],
    ['HTTPS_PROXY', false],
    ['http_proxy', false],
    ['NODE_OPTIONS', false],
    ['LD_PRELOAD', false],
    ['PATH', false],
    ['HOME', false],
    ['SOME_SERVICE_TOKEN', false],
    ['A B', false],
  ])('env %s → %s', (key, allowed) => {
    expect(scenarioMaySetEnv(key)).toBe(allowed);
  });

  it.each([
    ['notes.md', true],
    ['memory/facts.md', true],
    ['agent.config.json', true],
    ['../x', false],
    ['a/../../x', false],
    ['/etc/passwd', false],
    ['C:\\x', false],
    ['./x', false],
    ['', false],
  ])('file %s → %s', (path, allowed) => {
    expect(scenarioMayWriteFile(path)).toBe(allowed);
  });

  it('a setup with nothing left is no setup', () => {
    expect(sanitizeScenarioSetup({ env: { RANCH_ADMIN: 'true' } })).toEqual({
      setup: null,
      dropped: ['env "RANCH_ADMIN"'],
    });
    expect(sanitizeScenarioSetup(null)).toEqual({ setup: null, dropped: [] });
  });
});

describe('paddockBlockedTools against the real runtime layout', () => {
  it('blocks every tool but the allowed ones', () => {
    const root = mkdtempSync(join(tmpdir(), 'paddock-281-tools-'));
    try {
      for (const name of ['exec', 'message', 'skill_load', 'brand_new'])
        writeTool(root, name, name);
      const blocked = paddockBlockedTools(root);
      expect(blocked).toContain('exec');
      expect(blocked).toContain('brand_new');
      expect(blocked).not.toContain('message');
      expect(blocked).not.toContain('skill_load');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
