// Shared plumbing for the timesheet scripts: git calls, `.env.project`, Plane and solidtime requests.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

// These scripts are read by a person or an agent: one line saying what is wrong, no stack.
process.on('uncaughtException', (error) => {
  console.error(`timesheet: ${error.message}`);
  process.exit(1);
});

// Where the tasks and the hours live. The same values as the project card, `.cursor/rules/project.mdc`.
export const TASKS_SITE = 'https://tasks.dreamvention.com';
export const TASKS_WORKSPACE = 'dreamvention';
export const TASKS_PROJECT_ID = '1bb00764-cb1b-4293-a28c-3a9c2fd4b8f8';
export const TIME_SITE = 'https://time.dreamvention.com';
export const TIME_ORGANIZATION_ID = '56b70c8c-e381-43da-a80a-6f8e045271dd';

// Task ids look like RANCH-12. CLEAN-<n> is the Jira project RANCH replaced: such an id can
// still name work in a commit or a time entry, but nothing is looked up for it any more.
export const TASK_PREFIX = 'RANCH';
export const LEGACY_PREFIX = 'CLEAN';

// The first day solidtime holds hours for this repo. Before it, hours were estimated from
// Jira, which these scripts no longer read.
export const TRACKED_SINCE = '2026-11-30';

export const taskUrl = (key) =>
  key.startsWith(`${TASK_PREFIX}-`) ? `${TASKS_SITE}/${TASKS_WORKSPACE}/browse/${key}/` : '';

export function git(cwd, args) {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'ignore'],
  }).trim();
}

export function tryGit(cwd, args) {
  try {
    return git(cwd, args);
  } catch {
    return '';
  }
}

export function repoRoot() {
  const root = tryGit(process.cwd(), ['rev-parse', '--show-toplevel']);
  if (!root) throw new Error('Run this from inside the git clone.');
  return root;
}

// A worktree may not carry its own `.env.project`, so the main checkout is the second place to look.
export function loadEnv(root) {
  const candidates = [join(root, '.env.project')];
  const common = tryGit(root, ['rev-parse', '--git-common-dir']);
  if (common) candidates.push(join(dirname(resolve(root, common)), '.env.project'));
  const file = candidates.find((path) => existsSync(path));
  if (!file) throw new Error('.env.project not found. It holds TASKS_API_KEY and TIME_API_KEY.');

  const env = {};
  for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
    const match = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (match) env[match[1]] = match[2].trim().replace(/^(["'])(.*)\1$/, '$2');
  }
  for (const key of ['TASKS_API_KEY', 'TIME_API_KEY']) {
    if (!env[key]) throw new Error(`${key} is missing in .env.project. It comes from Infisical: bun run env:pull.`);
  }
  return env;
}

function client(name, base, headers) {
  return async function request(path, { allowMissing = false } = {}) {
    const response = await fetch(base + path, { headers: { Accept: 'application/json', ...headers } });
    if (allowMissing && (response.status === 404 || response.status === 403)) return null;
    if (!response.ok) {
      const body = (await response.text()).slice(0, 300);
      throw new Error(`${name} ${response.status} on ${path.split('?')[0]}: ${body}`);
    }
    return response.json();
  };
}

// Plane. Lists come back in pages: `results` plus a cursor for the next one.
export function planeClient(env) {
  const plane = client('Plane', `${TASKS_SITE}/api/v1`, { 'X-API-Key': env.TASKS_API_KEY });
  plane.project = `/workspaces/${TASKS_WORKSPACE}/projects/${TASKS_PROJECT_ID}`;
  plane.list = async (path) => {
    const items = [];
    let cursor;
    do {
      const query = new URLSearchParams({ per_page: '100' });
      if (cursor) query.set('cursor', cursor);
      const page = await plane(`${path}?${query}`);
      if (Array.isArray(page)) return page;
      items.push(...(page.results ?? []));
      cursor = page.next_page_results ? page.next_cursor : null;
    } while (cursor);
    return items;
  };
  return plane;
}

// solidtime. An employee's key reads only its owner's entries, and only when it names them.
export function timeClient(env) {
  const time = client('solidtime', `${TIME_SITE}/api/v1`, { Authorization: `Bearer ${env.TIME_API_KEY}` });
  time.organization = `/organizations/${TIME_ORGANIZATION_ID}`;
  time.entries = async (memberId, from, to) => {
    const limit = 500;
    const stamp = (date) => date.toISOString().replace(/\.\d+Z$/, 'Z');
    const entries = [];
    for (;;) {
      const query = new URLSearchParams({
        member_id: memberId,
        start: stamp(from),
        end: stamp(to),
        limit: String(limit),
        offset: String(entries.length),
      });
      const page = await time(`${time.organization}/time-entries?${query}`);
      entries.push(...(page.data ?? []));
      if (!page.data?.length || entries.length >= (page.meta?.total ?? 0)) return entries;
    }
  };
  return time;
}

const pad = (n) => String(n).padStart(2, '0');

export const localDate = (date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
export const localTime = (date) => `${pad(date.getHours())}:${pad(date.getMinutes())}`;

// 835 seconds -> "0:13". Seconds are dropped, not rounded up: a minute not finished is not a minute.
export const clock = (seconds) => `${Math.floor(seconds / 3600)}:${pad(Math.floor((seconds % 3600) / 60))}`;

// The table counts in quarter hours. Anything tracked at all is at least one quarter.
export const QUARTER = 0.25;
export const toHours = (seconds) => Math.max(QUARTER, Math.round(seconds / 900) * QUARTER);

export const DAY_NAMES = ['Вс', 'Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб'];

// "2026-09" -> local-time bounds of the month and its name for file names.
export function monthBounds(month) {
  const match = /^(\d{4})-(\d{2})$/.exec(month ?? '');
  if (!match || Number(match[2]) < 1 || Number(match[2]) > 12) {
    throw new Error(`--month expects YYYY-MM, got "${month}".`);
  }
  const year = Number(match[1]);
  const index = Number(match[2]) - 1;
  return { start: new Date(year, index, 1), end: new Date(year, index + 1, 1) };
}

// Before the 15th people are closing the month that just ended; after it, the current one.
export function defaultMonth(now = new Date()) {
  const anchor = now.getDate() >= 15 ? now : new Date(now.getFullYear(), now.getMonth() - 1, 1);
  return `${anchor.getFullYear()}-${pad(anchor.getMonth() + 1)}`;
}

export function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i += 1) {
    const match = /^--([a-z-]+)(?:=(.*))?$/.exec(argv[i]);
    if (!match) throw new Error(`Unexpected argument "${argv[i]}".`);
    if (match[2] !== undefined) args[match[1]] = match[2];
    else if (argv[i + 1] !== undefined && !argv[i + 1].startsWith('--')) args[match[1]] = argv[(i += 1)];
    else args[match[1]] = true;
  }
  return args;
}
