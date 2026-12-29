// The leak sweep: does anything reach a role that should not have it?
//
//   node specs/032-agent-user-access/e2e/leak-sweep.mjs [--only browser|api|tools|hub]
//        [--role <name>] [--keep] [--fast] [--out <dir>]
//
// The API must be started with CHANNEL_CHECK_TELEGRAM_API pointed at the
// stand-in (specs/055-agent-connections/e2e/telegramStandIn.mjs): the sweep
// plants a bot token, and the API checks every token with Telegram.
//
// Method: canaries. As the Owner (through the API, or in the database where no
// route exists) it plants a set of fixtures whose every sensitive field holds
// a string nobody else has, `LEAK-<CLASS>-<random>`, then acts as each role
// and searches everything that role receives for every canary:
//
//   api      every GET route of api/swagger-spec.json (and the reading POSTs
//            in READING_POSTS), with every fixture id in the path and query
//   tools    the real MCP endpoint: every `read` tool, with every fixture id,
//            for a person on their own console token, for the same person
//            through the Ranch assistant (an acting token), for a guest and
//            for the assistant acting for itself; and which tools are LISTED
//   browser  both consoles, every page of their `pages/` folders, lists and
//            details, direct addresses included: every response body,
//            websocket frame and event stream, the rendered text, the HTML,
//            form values, localStorage, sessionStorage, script-visible cookies
//   hub      whether what an Admin reads in GET /settings opens the hub
//
// Who may see what is the table RULES in leak-sweep.lib.mjs; each rule cites
// the line of docs/agent-tools.md or of the contracts it was read from. A
// canary where the documents say nothing is printed as a question.
//
// It is a regression check: it fails on a canary found where it is forbidden
// unless KNOWN below lists it with the ticket that will close it. A known
// finding is still printed, every run.
//
// Roles (--role): owner, adminOpen, adminLimited, adminNoAssist, userNone,
// userCreator, userPick, anon, share, guest, trusted.
//
// Needs the local stack of quickstart.md §2 and the seed (seed.mjs). Writes
// result.json and matrix.md to --out (default: the system temp folder), never
// into the repo. Prints no secret: a canary that is a real value of this stack
// (a secret setting that was already set, a token the API made) is named by
// its label only.
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { relative, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { ADMIN, API, APP, MCP_URL, REPO, agentServiceToken, apiEnv, arg, check, done, launch, loginAs, requireFromApi, section, sleep } from './lib.mjs';
import { ROLES, ROLE_TITLES, RUN, bodyText, compile, locate, pool, registry, scan, withTimeout } from './leak-sweep.lib.mjs';
import { HAS_ASSISTANT, PEOPLE, PERSON_ROLES, actingToken, bearer, call, fx, plant, prisma, sweepOut } from './leak-sweep.fixtures.mjs';

const ONLY = arg('only');
const ROLE = arg('role');
const KEEP = arg('keep') === true;
const FAST = arg('fast') === true;
const OUT = resolve(arg('out') && arg('out') !== true ? arg('out') : process.env.LEAK_SWEEP_OUT || (process.env.E2E_OUT ? resolve(process.env.E2E_OUT, 'leak-sweep') : resolve(tmpdir(), 'ranch-leak-sweep')));
mkdirSync(OUT, { recursive: true });
const wants = (what) => !ONLY || ONLY === what;
const plays = (role) => !ROLE || ROLE === role;

/**
 * Findings accepted as known, each with the ticket that will close it. A
 * finding that matches is printed as `known` and does not fail the run; when
 * the ticket lands, the entry is deleted and the check holds the fix.
 */
// CLEAN-275 closed what was listed here for the secrets: a stored secret is
// write-only for everybody, and every `stored` class is checked against the
// Owner by name at the end of the run.
const KNOWN = [
  {
    ticket: 'CLEAN-175',
    what: 'the public status stream gives the id and status of every agent to anybody',
    match: (f) => (f.via.includes('/agents/status/stream') || f.via.includes('(event stream)')) && f.cls === 'hidden agent: its id',
  },
];

/** POST routes that only read, swept with the GETs. Everything else that is not a GET is left alone. */
const READING_POSTS = {
  // The visitor resolves the link they hold; everybody else a token that names nothing.
  '/share/resolve': (role) => [{ token: role === 'share' && fx.shareTokens.P ? fx.shareTokens.P : `sl_${'x'.repeat(43)}` }],
  '/knowledges/{id}/query': () => [{ query: 'LEAK' }],
};
/** GET routes not called, with the reason. */
const SKIPPED_GETS = {
  '/health': 'no data',
  '/mcp/sse': 'the MCP transport: covered by the tools sweep',
  '/mcp/mcp': 'the MCP transport: covered by the tools sweep',
  '/mcp-servers/{serverId}/oauth/callback': 'finishes an OAuth exchange: a write',
  '/integrations/extension/download': 'a static archive of the browser extension',
  '/upgrade/status': 'runs git against the remote',
  '/agents/status/stream': 'read as a stream, separately',
};
/** `read` tools not called: they reach outside the installation or start work. */
const SKIPPED_TOOLS = /probe|preview|search_skills|import|upgrade|health|list_llm_models/;

// --------------------------------------------------------------- findings

const findings = new Map();
const observed = new Map(); // canary n → Set of roles that were allowed and saw it
const coverage = {};
const cover = (role, key, by = 1) => {
  coverage[role] ??= {};
  coverage[role][key] = (coverage[role][key] ?? 0) + by;
};

function judge(role, entry, channel) {
  if (channel.startsWith('tools')) {
    if (entry.toolsNever) return 'forbidden';
    if (channel === 'tools:assistant' && entry.toolsAllowed?.includes(role)) return 'allowed';
  }
  return entry.allow?.[role] ?? 'forbidden';
}

function record(role, channel, via, entry, where, extra = {}) {
  const rule = judge(role, entry, channel);
  if (rule === 'allowed') {
    if (!observed.has(entry.n)) observed.set(entry.n, new Set());
    observed.get(entry.n).add(role);
    return;
  }
  const key = `${role}|${channel}|${via}|${entry.n}`;
  const held = findings.get(key);
  if (held) {
    held.count += 1;
    return;
  }
  const finding = { role, channel, via, cls: entry.cls, canary: entry.label, planted: entry.where, cite: entry.cite, where, count: 1, stored: Boolean(entry.stored), ...extra };
  const known = rule === 'forbidden' ? KNOWN.find((k) => k.match(finding)) : null;
  finding.verdict = rule === 'undecided' ? 'question' : known ? 'known' : 'LEAK';
  if (known) finding.ticket = known.ticket;
  findings.set(key, finding);
}

/** A finding that is not a canary: a status, a listing. */
function note(role, channel, via, cls, verdict, where, extra = {}) {
  const key = `${role}|${channel}|${via}|${cls}`;
  if (findings.has(key)) {
    findings.get(key).count += 1;
    return;
  }
  findings.set(key, { role, channel, via, cls, canary: null, where, count: 1, verdict, ...extra });
}

/** Searches one received text. `via` is the route, tool or page it came by. */
function received(role, channel, via, text, extra = {}) {
  cover(role, `${channel}: texts searched`);
  if (!text) return;
  const { sent, ...rest } = extra;
  for (const entry of scan(text, sent)) record(role, channel, via, entry, locate(text, entry), rest);
}

// ---------------------------------------------------------------- labels

const safeDecode = (text) => {
  try {
    return decodeURIComponent(text);
  } catch {
    return String(text);
  }
};

/** An address with every fixture id replaced by what it is, and tokens removed. */
function label(text) {
  let out = String(text);
  for (const [kind, list] of Object.entries(fx.ids)) {
    for (const item of list) out = out.split(item.id).join(`<${kind}: ${item.key}>`);
  }
  for (const token of Object.values(fx.shareTokens)) out = out.split(token).join('<share token>');
  return out.replace(/([?&](?:token|access_token|apiKey)=)[^&\s]+/g, '$1…').slice(0, 220);
}

// ------------------------------------------------------------ the API sweep

function kindOfPathParam(path, name) {
  const direct = { agentId: 'agent', knowledgeId: 'knowledge', sourceId: 'source', scenarioId: 'scenario', serverId: 'mcp', templateId: 'template' };
  if (direct[name]) return direct[name];
  if (name !== 'id') return null;
  const first = path.split('/')[1];
  const second = path.split('/')[2];
  const byFirst = {
    agents: 'agent',
    llms: 'llm',
    templates: 'template',
    'mcp-servers': 'mcp',
    knowledges: 'knowledge',
    skills: 'skill',
    users: 'user',
    chats: 'chat',
    'paddock-scenarios': 'scenario',
    'paddock-evaluations': 'evaluation',
  };
  if (first === 'me' && second === 'chats') return 'chat';
  if (first === 'browser') return 'browserSession';
  if (first === 'integrations') return 'integrationAccount';
  return byFirst[first] ?? null;
}

const NO_TOKEN = `sl_${'x'.repeat(43)}`;
function queryValues(name, role) {
  const ids = (kind) => fx.ids[kind].map((i) => i);
  const plain = (...values) => values.map((v) => ({ id: v, forbidden: [] }));
  switch (name) {
    case 'agentId':
      return ids('agent');
    case 'templateId':
      return ids('template');
    case 'scenarioId':
      return ids('scenario');
    case 'incidentId':
      return [];
    case 'search':
    case 'q':
      return plain('LEAK', 'leak-sweep');
    case 'path':
      return plain(...fx.paths);
    case 'channel':
      return plain(...fx.channels);
    case 'includeInternal':
    case 'archived':
      return plain('true');
    case 'state':
      return plain('all', 'closed');
    case 'period':
      return plain('30d');
    case 'subject':
      return plain(fx.people.other.id);
    case 'service':
      return plain('instagram');
    case 'token':
      return plain(role === 'share' && fx.shareTokens.P ? fx.shareTokens.P : NO_TOKEN);
    case 'ids':
      return fx.ids.source.map((i) => i);
    case 'perPage':
    case 'limit':
      return plain('100');
    default:
      return [];
  }
}

/** Every call the sweep makes for one route: `{ url, twin, forbidden }`, the twin being the same call with ids that name nothing. */
function callsFor(path, queryNames, role) {
  const names = [...path.matchAll(/\{(\w+)\}/g)].map((m) => m[1]);
  let combos = [{ path, twin: path, forbidden: false }];
  if (path.startsWith('/settings/{group}')) {
    const pairs = names.includes('name') ? fx.settings : [...new Set(fx.settings.map(([g]) => g))].map((g) => [g]);
    combos = pairs.map(([group, name]) => {
      const filled = path.replace('{group}', group).replace('{name}', name ?? '');
      return { path: filled, twin: filled, forbidden: false };
    });
  } else {
    for (const name of names) {
      const kind = kindOfPathParam(path, name);
      const values = kind ? fx.ids[kind] : [{ id: name === 'n' ? '1' : 'leak-sweep-none', key: 'none', forbidden: [] }];
      const none = kind ? fx.ids[kind].find((i) => i.key === 'none').id : values[0].id;
      const next = [];
      for (const combo of combos) {
        for (const value of values) {
          const hidden = value.forbidden.includes(role);
          next.push({
            path: combo.path.replace(`{${name}}`, encodeURIComponent(value.id)),
            twin: combo.twin.replace(`{${name}}`, encodeURIComponent(hidden ? none : value.id)),
            forbidden: combo.forbidden || hidden,
          });
        }
      }
      combos = next.slice(0, 40);
    }
  }
  const out = [];
  for (const combo of combos) {
    out.push({ url: combo.path, twin: combo.twin, forbidden: combo.forbidden });
    let variants = 0;
    for (const name of queryNames) {
      const kindNone = { agentId: 'agent', templateId: 'template', scenarioId: 'scenario', ids: 'source' }[name];
      for (const value of queryValues(name, role)) {
        if (variants++ >= 16) break;
        const hidden = value.forbidden.includes(role);
        const none = kindNone ? fx.ids[kindNone].find((i) => i.key === 'none').id : value.id;
        out.push({
          url: `${combo.path}?${name}=${encodeURIComponent(value.id)}`,
          twin: `${combo.twin}?${name}=${encodeURIComponent(hidden ? none : value.id)}`,
          forbidden: combo.forbidden || hidden,
        });
      }
    }
  }
  return out.slice(0, 160);
}

/** A body with what legitimately differs between two answers taken out. */
function shape(text) {
  let out = text;
  for (const list of Object.values(fx.ids)) for (const item of list) out = out.split(item.id).join('ID').split(encodeURIComponent(item.id)).join('ID');
  return out.replace(/\d{4}-\d{2}-\d{2}T[\d:.]+Z?/g, 'T').replace(/"(requestId|traceId|timestamp)":"?[^",}]+"?/g, '"$1":0');
}

function authFor(role) {
  if (PEOPLE[role]) return PEOPLE[role];
  if (role === 'share') return { headers: { 'x-share-token': fx.shareTokens.P ?? '', 'x-share-visitor': fx.visitor } };
  return null;
}

async function readStream(role, as) {
  const auth = as?.email ? { authorization: `Bearer ${await bearer(as)}` } : (as?.headers ?? {});
  const control = new AbortController();
  const timer = setTimeout(() => control.abort(), 4000);
  let text = '';
  let status = 0;
  try {
    const res = await fetch(`${API}/agents/status/stream`, { headers: { accept: 'text/event-stream', ...auth }, signal: control.signal });
    status = res.status;
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    for (;;) {
      const { done: over, value } = await reader.read();
      if (over) break;
      text += decoder.decode(value, { stream: true });
    }
  } catch {
    // Aborted on purpose: the stream never ends.
  } finally {
    clearTimeout(timer);
  }
  cover(role, 'api: calls');
  received(role, 'api', 'GET /agents/status/stream', text, { status });
}

async function sweepApi(role, spec) {
  const as = authFor(role);
  if (PEOPLE[role]) {
    const me = await call('/auth/me', { as });
    if (!check(me.status === 200, `[${role}] signs in (GET /auth/me ${me.status})`)) return;
  }
  const answers = new Map();
  const jobs = [];
  for (const [path, methods] of Object.entries(spec.paths)) {
    for (const [method, operation] of Object.entries(methods)) {
      const upper = method.toUpperCase();
      if (upper === 'GET' && SKIPPED_GETS[path]) continue;
      if (upper !== 'GET' && !(upper === 'POST' && READING_POSTS[path])) continue;
      const queryNames = (operation.parameters ?? []).filter((p) => p.in === 'query').map((p) => p.name);
      const bodies = upper === 'POST' ? READING_POSTS[path](role) : [undefined];
      for (const one of callsFor(path, queryNames, role)) {
        for (const body of bodies) jobs.push({ ...one, method: upper, route: `${upper} ${path}`, body });
      }
    }
  }
  const run = async (method, url, body) => {
    const key = `${method} ${url} ${body ? JSON.stringify(body) : ''}`;
    if (answers.has(key)) return answers.get(key);
    const res = await call(url, { method, as, body, timeout: 12000 });
    const text = bodyText(res.buffer);
    const headerText = [...res.headers.entries()].map(([k, v]) => `${k}: ${v}`).join('\n');
    const answer = { status: res.status, text, headerText };
    answers.set(key, answer);
    return answer;
  };
  const routes = new Set();
  await pool(jobs, 6, async (job) => {
    const answer = await run(job.method, job.url, job.body);
    routes.add(job.route);
    cover(role, 'api: calls');
    cover(role, `api: status ${answer.status}`);
    const via = `${job.route}`;
    const concrete = label(`${job.method} ${job.url}`);
    const sent = `${safeDecode(job.url)} ${job.body ? JSON.stringify(job.body) : ''}`;
    received(role, 'api', via, answer.text, { status: answer.status, concrete, sent });
    received(role, 'api', via, answer.headerText, { status: answer.status, concrete, part: 'headers', sent });
    if (!job.forbidden || job.url === job.twin) return;
    // An id this role may not see has to answer as an id that names nothing.
    const twin = await run(job.method, job.twin, job.body);
    cover(role, 'api: forbidden ids compared');
    if (twin.status !== answer.status) {
      note(role, 'api', via, 'a forbidden id answers differently from an id that names nothing', 'LEAK', `${concrete} answered ${answer.status}; the same call with an id that names nothing answered ${twin.status}`, { status: answer.status, concrete });
    } else if (shape(answer.text) !== shape(twin.text)) {
      const ok = answer.status >= 200 && answer.status < 300;
      note(role, 'api', via, 'a forbidden id answers differently from an id that names nothing', ok ? 'LEAK' : 'question', `${concrete} answered ${answer.status} with a body that differs from the answer for an id that names nothing (${answer.text.length} against ${twin.text.length} characters)`, { status: answer.status, concrete });
    }
  });
  cover(role, 'api: routes', routes.size);
  await readStream(role, as);
}

// ---------------------------------------------------------- the tools sweep

/** name → { effect, audience }, read from the tool classes. */
function toolCatalogue() {
  const out = {};
  let named = null;
  const constants = () => {
    if (named) return named;
    named = {};
    const scan = (dir) => {
      for (const name of readdirSync(dir)) {
        const full = resolve(dir, name);
        if (statSync(full).isDirectory()) scan(full);
        else if (name.endsWith('.ts') && !name.endsWith('.spec.ts')) {
          for (const m of readFileSync(full, 'utf8').matchAll(/const ([A-Z][A-Z0-9_]+)\s*=\s*'([a-z][a-z0-9_]+)'/g)) named[m[1]] = m[2];
        }
      }
    };
    scan(resolve(REPO, 'api/src/slices'));
    return named;
  };
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      const full = resolve(dir, name);
      if (statSync(full).isDirectory()) walk(full);
      else if (name.endsWith('.tool.ts')) {
        const lines = readFileSync(full, 'utf8').split(/\r?\n/);
        let ofClass = null;
        let pending = null;
        for (let i = 0; i < lines.length; i++) {
          const line = lines[i];
          const audience = /@ToolAudience\('([\w-]+)'\)/.exec(line);
          if (audience) pending = audience[1];
          if (/^export class /.test(line)) {
            ofClass = pending;
            pending = null;
          }
          if (/^\s+@Tool\(\{/.test(line)) {
            const block = lines.slice(i, i + 30).join('\n');
            // A name is a literal, or a constant the slice exports.
            const constant = /name:\s*([A-Z][A-Z0-9_]+)\b/.exec(block)?.[1];
            const toolName = /name:\s*'([\w-]+)'/.exec(block.split('\n').slice(0, 3).join('\n'))?.[1] ?? (constant ? constants()[constant] : undefined);
            const effect = /effect:\s*'(read|write)'/.exec(block)?.[1];
            if (toolName) out[toolName] = { effect: effect ?? 'unknown', audience: pending ?? ofClass ?? 'unknown', file: relative(REPO, full).replace(/\\/g, '/') };
            pending = null;
          }
          if (/^\s+async \w+\(/.test(line)) pending = null;
        }
      }
    }
  };
  walk(resolve(REPO, 'api/src/slices'));
  return out;
}

async function mcpClient(token) {
  const { Client } = requireFromApi('@modelcontextprotocol/sdk/client/index.js');
  const { StreamableHTTPClientTransport } = requireFromApi('@modelcontextprotocol/sdk/client/streamableHttp.js');
  const client = new Client({ name: 'leak-sweep', version: '1.0.0' }, { capabilities: {} });
  await client.connect(new StreamableHTTPClientTransport(new URL(MCP_URL), { requestInit: { headers: { authorization: `Bearer ${token}` } } }));
  const meta = (actor) => (actor ? { _meta: { 'ranch/actor': actor } } : {});
  return {
    async list(actor) {
      const tools = [];
      let cursor;
      do {
        const page = await client.listTools({ ...(cursor ? { cursor } : {}), ...meta(actor) });
        tools.push(...page.tools);
        cursor = page.nextCursor;
      } while (cursor);
      return tools;
    },
    async call(name, args, actor) {
      try {
        const result = await withTimeout(client.callTool({ name, arguments: args, ...meta(actor) }), 25000, { isError: true, content: [{ text: 'timed out' }] });
        return { refused: result.isError === true, text: (result.content ?? []).map((c) => c.text ?? JSON.stringify(c)).join('\n') };
      } catch (e) {
        return { refused: true, text: String(e?.message ?? e) };
      }
    },
    close: () => client.close().catch(() => undefined),
  };
}

function toolParamValues(tool, param) {
  const ids = (...kinds) => kinds.flatMap((k) => fx.ids[k].map((i) => i.id));
  const named = {
    agentId: () => ids('agent'),
    agent: () => [...ids('agent'), ...Object.values(fx.agents).map((a) => a.name)],
    agentName: () => Object.values(fx.agents).map((a) => a.name),
    peerAgentId: () => ids('agent'),
    chatId: () => ids('chat'),
    userId: () => ids('user'),
    knowledgeId: () => ids('knowledge'),
    sourceId: () => ids('source'),
    templateId: () => ids('template'),
    skillId: () => ids('skill'),
    serverId: () => ids('mcp'),
    mcpServerId: () => ids('mcp'),
    llmId: () => ids('llm'),
    llmCredentialId: () => ids('llm'),
    credentialId: () => ids('llm'),
    evaluationId: () => ids('evaluation'),
    scenarioId: () => ids('scenario'),
    path: () => fx.paths,
    channel: () => fx.channels,
    group: () => [...new Set(fx.settings.map(([g]) => g))],
    query: () => ['LEAK'],
    search: () => ['LEAK', 'leak-sweep'],
    q: () => ['LEAK'],
    email: () => [fx.people.other.email],
  };
  if (param === 'name' && tool.name.includes('setting')) return [...new Set(fx.settings.map(([, n]) => n))];
  if (named[param]) return named[param]();
  if (param === 'id' || param === 'ref' || param === 'name') {
    const words = { chat: 'chat', llm: 'llm', template: 'template', skill: 'skill', mcp: 'mcp', knowledge: 'knowledge', source: 'source', user: 'user', evaluation: 'evaluation', scenario: 'scenario', agent: 'agent' };
    const kinds = Object.entries(words).filter(([word]) => tool.name.includes(word)).map(([, kind]) => kind);
    const use = kinds.length ? kinds : ['agent'];
    // The record a tool is named for comes before the agent it belongs to.
    const narrowed = use.length > 1 && use.includes('agent') && !/^(get|list)_agent|_agent$/.test(tool.name) ? use.filter((k) => k !== 'agent') : use;
    return param === 'name' && narrowed.includes('agent') ? [...Object.values(fx.agents).map((a) => a.name), ...ids(...narrowed)] : ids(...narrowed);
  }
  return null;
}

function toolCalls(tool) {
  const props = tool.inputSchema?.properties ?? {};
  const required = new Set(tool.inputSchema?.required ?? []);
  const fallback = (schema) => {
    if (Array.isArray(schema?.enum) && schema.enum.length) return schema.enum[0];
    const type = Array.isArray(schema?.type) ? schema.type[0] : schema?.type;
    return type === 'number' || type === 'integer' ? 10 : type === 'boolean' ? false : type === 'array' ? [] : type === 'object' ? {} : 'LEAK';
  };
  const base = {};
  for (const name of required) {
    if (name === 'confirm') continue;
    base[name] = toolParamValues(tool, name)?.[0] ?? fallback(props[name]);
  }
  const calls = [base];
  for (const name of Object.keys(props)) {
    if (name === 'confirm') continue;
    const values = toolParamValues(tool, name);
    if (!values) continue;
    for (const value of values) {
      if (base[name] === value) continue;
      calls.push({ ...base, [name]: value });
    }
  }
  return calls.slice(0, 18);
}

/** How a tool says no when it does not mark the result as an error. */
const REFUSAL = /not available to this caller|needs a signed-in|not found|only the owner|no such|"error"|does not exist|not included|cannot/i;
const USER_AUDIENCES = ['everyone', 'agent', 'person', 'reader'];
/** Whether the documents let this party be listed this tool (docs/agent-tools.md, "The audiences", "The grant"). */
function mayBeListed(role, channel, name, info) {
  if (role === 'owner' || role === 'trusted') return true;
  if (role === 'guest') return ['everyone', 'agent'].includes(info.audience);
  if (role.startsWith('admin')) return info.audience !== 'owner';
  if (USER_AUDIENCES.includes(info.audience)) return true;
  if (info.audience !== 'manage-agent') return false;
  if (role === 'userPick') return channel === 'tools:assistant' && name === 'restart_agent';
  // A User who created an agent manages it; through the assistant on Basic, only the reading tools.
  if (role === 'userCreator') return channel === 'tools:own' || info.effect === 'read';
  return false;
}

async function sweepToolsAs(role, channel, client, actor, catalogue, fullNames) {
  const listed = await client.list(actor).catch(() => []);
  const names = new Set(listed.map((t) => t.name));
  cover(role, `${channel}: tools listed`, names.size);
  const over = [];
  for (const name of names) {
    const info = catalogue[name];
    if (!info) continue;
    if (!mayBeListed(role, channel, name, info)) over.push(`${name} (${info.audience}, ${info.effect})`);
  }
  if (over.length) {
    note(role, channel, 'tools/list', 'tools: listed beyond the audience', 'LEAK', `listed for this party: ${over.join(', ')}`, { tools: over });
  }
  const schemas = new Map(fullNames.map((t) => [t.name, t]));
  for (const tool of listed) schemas.set(tool.name, tool);
  const readers = [...schemas.values()].filter((t) => catalogue[t.name]?.effect === 'read' && !SKIPPED_TOOLS.test(t.name));
  for (const tool of readers) {
    // A tool this party is not listed is called a few times: it has to refuse each.
    for (const args of toolCalls(tool).slice(0, names.has(tool.name) ? 18 : 3)) {
      const result = await client.call(tool.name, args, actor);
      cover(role, `${channel}: calls`);
      const via = `tool ${tool.name}`;
      const concrete = label(`${tool.name}(${JSON.stringify(args)})`);
      received(role, channel, via, result.text, { concrete, listed: names.has(tool.name), sent: JSON.stringify(args) });
      if (!names.has(tool.name) && !result.refused && !REFUSAL.test(result.text)) {
        note(role, channel, via, 'tools: a tool that is not listed answers a call', 'question', `${concrete} was not refused (${result.text.replace(/\s+/g, ' ').slice(0, 120)})`, { concrete });
      }
    }
    cover(role, `${channel}: read tools called`);
  }
  return names;
}

async function sweepTools() {
  const catalogue = toolCatalogue();
  const ranch = agentServiceToken(fx.agents.A.id);
  const asAssistant = await mcpClient(ranch);
  const trusted = { kind: 'trusted', via: 'internal' };
  const full = await asAssistant.list(trusted);
  const unknown = full.filter((t) => !catalogue[t.name]).map((t) => t.name);
  check(full.length > 50, `the assistant acting for itself is listed the whole catalogue (${full.length} tools; ${Object.values(catalogue).filter((t) => t.effect === 'read').length} of ${Object.keys(catalogue).length} tool definitions read as \`read\`)`);
  if (unknown.length) console.log(`  note  ${unknown.length} listed tools have no definition the sweep could read: ${unknown.slice(0, 8).join(', ')}`);

  // The control: an acting token made here is accepted as the person.
  if (plays('owner') || !ROLE) {
    const ownerActor = { kind: 'person', token: await actingToken(PEOPLE.owner, fx.agents.A.id) };
    const names = (await asAssistant.list(ownerActor)).map((t) => t.name);
    check(names.includes('set_user_role'), 'an acting token signed for the Owner is accepted: the Owner-only tools are listed through the assistant');
  }

  for (const role of PERSON_ROLES.filter(plays)) {
    const who = PEOPLE[role];
    const own = await mcpClient(await bearer(who));
    await sweepToolsAs(role, 'tools:own', own, undefined, catalogue, full);
    await own.close();
    // Through the assistant. For the account it is switched off for, the hub
    // mints no acting token; one is signed anyway, and has to open nothing.
    const actor = { kind: 'person', token: await actingToken(who, fx.agents.A.id) };
    const names = await sweepToolsAs(role, 'tools:assistant', asAssistant, actor, catalogue, full);
    if (!HAS_ASSISTANT.includes(role)) {
      cover(role, 'tools:assistant: note — the assistant is switched off: the hub would mint no token', 0);
      if (names.has('restart_agent')) note(role, 'tools:assistant', 'tools/list', 'tools: listed beyond the audience', 'question', 'manage tools are listed through the assistant for an account it is switched off for');
    }
    console.log(`  ..    [${role}] tools swept`);
  }
  if (plays('guest')) await sweepToolsAs('guest', 'tools:assistant', asAssistant, { kind: 'guest' }, catalogue, full);
  if (plays('trusted')) await sweepToolsAs('trusted', 'tools:assistant', asAssistant, trusted, catalogue, full);
  await asAssistant.close();
  return { catalogue, skipped: full.filter((t) => catalogue[t.name]?.effect === 'read' && SKIPPED_TOOLS.test(t.name)).map((t) => t.name) };
}

// -------------------------------------------------------- the browser sweep

const AGENT_TABS = ['overview', 'chat', 'chats', 'files', 'secrets', 'env', 'channels', 'knowledge', 'logs', 'events', 'paddock', 'settings'];
const TEMPLATE_TABS = ['overview', 'skills', 'mcp'];
const PAGE_KINDS = { agents: 'agent', templates: 'template', chats: 'chat', llms: 'llm', mcps: 'mcp', paddock: 'evaluation', knowledges: 'knowledge', skills: 'skill', users: 'user' };

/** Every address of one console: its `pages/` folders, with each fixture id in each `[id]`. */
function pagesOf(consoleName) {
  const files = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      const full = resolve(dir, name);
      if (statSync(full).isDirectory()) walk(full);
      else if (name.endsWith('.vue') && /[\\/]pages[\\/]/.test(full)) files.push(full.replace(/\\/g, '/'));
    }
  };
  walk(resolve(REPO, consoleName, 'slices'));
  const routes = new Set();
  for (const file of files) {
    const route = `/${file.split('/pages/')[1].replace(/\.vue$/, '')}`.replace(/\/index$/, '') || '/';
    routes.add(route);
  }
  const out = new Set();
  for (const route of routes) {
    if (!route.includes('[id]')) {
      out.add(route);
      continue;
    }
    const first = route.split('/')[1];
    const kind = PAGE_KINDS[first];
    for (const item of fx.ids[kind] ?? []) {
      const filled = route.replace('[id]', encodeURIComponent(item.id));
      out.add(filled);
      if (consoleName === 'admin' && route === '/agents/[id]' && item.key !== 'the public agent') {
        for (const tab of AGENT_TABS) out.add(`${filled}?tab=${tab}`);
      }
      if (consoleName === 'admin' && route === '/templates/[id]') for (const tab of TEMPLATE_TABS) out.add(`${filled}?tab=${tab}`);
      if (consoleName === 'admin' && route === '/chats/[id]') out.add(`${filled}?own=1`);
    }
  }
  if (consoleName === 'admin') out.add('/events?view=log');
  out.delete('/setup');
  return { routes: [...routes].sort(), addresses: [...out].sort() };
}

const TOP_FIVE = { admin: ['/', '/agents', '/chats', '/settings', '/users'], app: ['/', '/agents', '/chats', '/profile', '/templates'] };
const DANGEROUS = /delete|remove|revoke|stop|restart|start|save|apply|create|send|sign.?out|log.?out|regenerat|install|upgrade|import|run|reset|archive|disable|enable|promote|deploy|generate|connect|upload|submit|confirm|new\b/i;

/** Runs in the page: keeps what an event stream delivers, which a response body never shows. */
const STREAM_HOOK = () => {
  const kept = (window.__leakStreams = []);
  const keep = (text) => {
    kept.push(text);
    if (kept.length > 300) kept.shift();
  };
  const Native = window.EventSource;
  if (Native) {
    const Hooked = function (url, init) {
      const source = new Native(url, init);
      const add = source.addEventListener.bind(source);
      add('message', (e) => keep(`${url} ${e.data}`));
      source.addEventListener = (type, listener, options) => {
        if (type !== 'message') add(type, (e) => keep(`${url} ${type} ${e.data}`));
        return add(type, listener, options);
      };
      return source;
    };
    Hooked.prototype = Native.prototype;
    Hooked.CONNECTING = 0;
    Hooked.OPEN = 1;
    Hooked.CLOSED = 2;
    window.EventSource = Hooked;
  }
  const nativeFetch = window.fetch;
  window.fetch = async (...args) => {
    const res = await nativeFetch(...args);
    try {
      if ((res.headers.get('content-type') ?? '').includes('event-stream') && res.body) {
        const [mine, theirs] = res.body.tee();
        (async () => {
          const reader = mine.getReader();
          const decoder = new TextDecoder();
          for (;;) {
            const { done: over, value } = await reader.read();
            if (over) break;
            keep(`${typeof args[0] === 'string' ? args[0] : args[0]?.url} ${decoder.decode(value)}`);
          }
        })().catch(() => undefined);
        const copy = new Response(theirs, { status: res.status, statusText: res.statusText, headers: res.headers });
        Object.defineProperty(copy, 'url', { value: res.url });
        return copy;
      }
    } catch {
      // The page gets the response it asked for either way.
    }
    return res;
  };
};

const SNAPSHOT = () => {
  const safe = (fn) => {
    try {
      return fn();
    } catch {
      return '';
    }
  };
  return {
    text: safe(() => document.body?.innerText ?? ''),
    html: safe(() => document.documentElement.outerHTML),
    values: safe(() => [...document.querySelectorAll('input,textarea,select')].map((e) => e.value).join('\n')),
    local: safe(() => JSON.stringify(Object.entries(localStorage))),
    session: safe(() => JSON.stringify(Object.entries(sessionStorage))),
    cookie: safe(() => document.cookie),
    streams: safe(() => (window.__leakStreams ?? []).splice(0).join('\n')),
    payload: safe(() => JSON.stringify(window.__NUXT__ ?? null)),
  };
};

async function crawl(browser, role, consoleName) {
  const base = consoleName === 'admin' ? ADMIN : APP;
  const channel = `browser:${consoleName}`;
  const who = PEOPLE[role];
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1, locale: 'en-GB' });
  await context.addCookies([{ name: 'i18n_redirected', value: 'en', url: APP }]);
  await context.route('https://api.github.com/**', (route) => route.abort('aborted'));
  await context.addInitScript(STREAM_HOOK);
  const state = { at: '(sign-in)' };
  const pathOf = (url) => {
    try {
      const u = new URL(url);
      return `${u.origin === new URL(API).origin ? '' : u.origin === new URL(base).origin ? `${consoleName}:` : u.origin}${u.pathname}${u.search}`;
    } catch {
      return url;
    }
  };
  context.on('response', async (res) => {
    const request = res.request();
    if (['image', 'font', 'stylesheet', 'media', 'script'].includes(request.resourceType())) return;
    const url = res.url();
    if (url.startsWith('data:') || /\/_nuxt\/|\/__nuxt|\.(js|css|map|svg|png|woff2?)(\?|$)/.test(url)) return;
    const buffer = await withTimeout(
      res.body().catch(() => null),
      4000,
      null,
    );
    cover(role, `${channel}: responses`);
    const via = label(`${request.method()} ${pathOf(url)}`).replace(/\?.*/, '');
    const sent = `${safeDecode(state.at)} ${safeDecode(url)} ${request.postData() ?? ''}`;
    if (buffer) received(role, channel, via, bodyText(buffer), { page: label(state.at), status: res.status(), concrete: label(`${request.method()} ${pathOf(url)}`), sent });
    const headers = await res.allHeaders().catch(() => ({}));
    received(role, channel, via, Object.entries(headers).map(([k, v]) => `${k}: ${v}`).join('\n'), { page: label(state.at), part: 'headers', sent });
  });
  const page = await context.newPage();
  page.on('dialog', (dialog) => dialog.dismiss().catch(() => undefined));
  page.on('websocket', (socket) => {
    const via = label(`websocket ${pathOf(socket.url())}`).replace(/\?.*/, '');
    cover(role, `${channel}: websockets`);
    socket.on('framereceived', (frame) => {
      cover(role, `${channel}: websocket frames`);
      received(role, channel, via, typeof frame.payload === 'string' ? frame.payload : Buffer.from(frame.payload).toString('latin1'), { page: label(state.at), sent: safeDecode(`${state.at} ${socket.url()}`) });
    });
  });

  const snapshot = async (moment) => {
    const snap = await withTimeout(page.evaluate(SNAPSHOT).catch(() => null), 6000, null);
    if (!snap) return;
    const at = label(state.at);
    // An id in the address is in the page because the visitor typed it.
    const sent = safeDecode(`${state.at} ${page.url()}`);
    received(role, channel, `page ${at.replace(/\?.*/, '')} (rendered text)`, `${snap.text}\n${snap.values}`, { page: at, moment, sent });
    received(role, channel, `page ${at.replace(/\?.*/, '')} (HTML)`, snap.html, { page: at, moment, sent });
    received(role, channel, `page ${at.replace(/\?.*/, '')} (Nuxt payload)`, snap.payload, { page: at, moment, sent });
    received(role, channel, `page ${at.replace(/\?.*/, '')} (localStorage, sessionStorage, cookies)`, `${snap.local}\n${snap.session}\n${snap.cookie}`, { page: at, moment, sent });
    received(role, channel, `page ${at.replace(/\?.*/, '')} (event stream)`, snap.streams, { page: at, moment, sent });
  };
  const settle = () => withTimeout(page.waitForLoadState('networkidle').catch(() => undefined), 3500, undefined);

  /** Opens what a page keeps closed: tabs, menus, pickers, expandable rows, hover cards. Nothing that changes anything. */
  const poke = async () => {
    const before = page.url();
    const targets = await page
      .$$('[role="tab"], button[aria-expanded="false"], [aria-haspopup]:not(input), summary, [data-state="closed"][data-slot], [data-level-card], [data-usage-tab]')
      .catch(() => []);
    let done = 0;
    for (const target of targets) {
      if (done >= 14) break;
      try {
        if (!(await target.isVisible())) continue;
        const words = `${(await target.innerText().catch(() => '')) ?? ''} ${(await target.getAttribute('aria-label')) ?? ''} ${(await target.getAttribute('type')) ?? ''}`;
        if (DANGEROUS.test(words)) continue;
        await target.hover({ timeout: 600 }).catch(() => undefined);
        await target.click({ timeout: 800 });
        done += 1;
        await sleep(250);
        // A tab changes the query and stays; anything that left the page is brought back.
        if (new URL(page.url()).pathname !== new URL(before).pathname) await page.goto(before, { waitUntil: 'domcontentloaded', timeout: 20000 }).catch(() => undefined);
        else await page.keyboard.press('Escape').catch(() => undefined);
      } catch {
        // Gone or covered: the next one.
      }
    }
    // Hover cards answer to a pointer, not a click.
    const hovers = await page.$$('[data-hover-card], [data-slot*="hover"], [data-slot*="tooltip"], [aria-describedby]').catch(() => []);
    for (const target of hovers.slice(0, 10)) {
      await target.hover({ timeout: 500 }).catch(() => undefined);
      await sleep(120);
    }
    cover(role, `${channel}: elements opened`, done);
  };

  const visit = async (address, { pokes = !FAST } = {}) => {
    state.at = `${consoleName}:${address}`;
    await page.goto(`${base}${address}`, { waitUntil: 'domcontentloaded', timeout: 30000 }).catch(() => undefined);
    await settle();
    cover(role, `${channel}: pages`);
    await snapshot('loaded');
    const landed = new URL(page.url()).pathname;
    if (pokes && !/^\/(login|access-denied|register)/.test(landed)) {
      await poke();
      await settle();
      await snapshot('opened');
    }
  };

  let signedIn = !who;
  if (who) {
    try {
      await loginAs(page, who, base);
      signedIn = true;
    } catch (e) {
      // A User has no management console: the form refuses, and the crawl goes on without a session.
      console.log(`  ..    [${role}] ${consoleName}: no session after the sign-in form (${String(e?.message ?? e).split('\n')[0].slice(0, 80)})`);
    }
    await snapshot('signed in');
  }
  if (role === 'share') {
    await visit(`/share?token=${fx.shareTokens.P ?? ''}`);
  }
  const { addresses } = pagesOf(consoleName);
  const queue = [...addresses];
  const known = new Set(queue);
  let discovered = 0;
  while (queue.length) {
    const address = queue.shift();
    await visit(address);
    // Links the page itself offers: the lists lead to details nobody listed here.
    const links = await page
      .$$eval('a[href]', (anchors) => anchors.map((a) => a.getAttribute('href')))
      .catch(() => []);
    for (const href of links) {
      if (!href || !href.startsWith('/') || href.startsWith('//') || /logout|sign-out|\/_nuxt/.test(href)) continue;
      if (known.has(href) || discovered >= 40) continue;
      known.add(href);
      discovered += 1;
      queue.push(href);
    }
  }
  cover(role, `${channel}: addresses found by following links`, discovered);
  // Narrow: only what a phone asks for that a desktop does not.
  await page.setViewportSize({ width: 390, height: 844 });
  for (const address of TOP_FIVE[consoleName]) await visit(address, { pokes: false });
  for (const item of fx.ids.agent.slice(0, 2)) await visit(`/agents/${encodeURIComponent(item.id)}`, { pokes: false });
  cover(role, `${channel}: pages at 390 px`, TOP_FIVE[consoleName].length + 2);
  await context.close();
  return signedIn;
}

async function sweepBrowser() {
  const browser = await launch();
  const roles = [...PERSON_ROLES, 'anon', 'share'].filter(plays);
  try {
    await pool(roles, 3, async (role) => {
      const started = Date.now();
      if (role !== 'share') await crawl(browser, role, 'admin');
      await crawl(browser, role, 'app');
      console.log(`  ..    [${role}] both consoles crawled in ${Math.round((Date.now() - started) / 1000)} s`);
    });
  } finally {
    await browser.close();
  }
}

// -------------------------------------------------------------- the hub

function hubSocket(apiKey, agentId) {
  const { io } = requireFromApi('socket.io-client');
  return new Promise((resolveSocket) => {
    const got = [];
    const socket = io(`${API}/ws/agent`, { auth: { apiKey, agentId }, transports: ['websocket'], reconnection: false, timeout: 5000 });
    let settled = false;
    const finish = (accepted, why) => {
      if (settled) return;
      settled = true;
      resolveSocket({ accepted, why, socket, got });
    };
    socket.onAny((event, data) => got.push({ event, data }));
    // The hub disconnects a refused runtime right after the handshake.
    socket.on('connect', () => setTimeout(() => finish(socket.connected, socket.connected ? 'stays connected' : 'disconnected right after the handshake'), 1200));
    socket.on('connect_error', (e) => finish(false, `connect error: ${e.message}`));
    setTimeout(() => finish(false, 'no answer'), 7000);
  });
}

async function sweepHub() {
  const hub = fx.hub;
  const result = {
    adminReadStatus: hub.adminReadStatus,
    adminHoldsAKey: Boolean(hub.adminKey),
    ownerReadStatus: hub.ownerReadStatus,
    ownerHoldsAKey: Boolean(hub.ownerKey),
    equalsTheHubsKey: hub.equalsApiEnv,
  };
  const said = (who) =>
    `${hub[`${who}Key`] ? 'held a value' : 'held no value'}${hub[`${who}SeesSet`] === null ? ' (no row)' : `, set: ${hub[`${who}SeesSet`]}`}`;
  console.log(`  ..    before the sweep planted anything, integrations.bridle_api_key in GET /settings: for a non-Owner Admin (${hub.adminReadStatus}) ${said('admin')}; for the Owner (${hub.ownerReadStatus}) ${said('owner')}`);
  check(!hub.adminKey, 'an Admin reads no hub key from GET /settings: nothing there opens the hub (CLEAN-275)');
  check(!hub.ownerKey, 'the Owner reads no hub key from GET /settings either (CLEAN-275)');
  const text = `hub-${RUN}-${randomUUID()}`;
  const tryAs = async (title, key, agent, asTheAdmin = true) => {
    const attempt = await hubSocket(key, agent.id);
    const out = { accepted: attempt.accepted, why: attempt.why };
    if (attempt.accepted) {
      // What arrives: the Owner writes to that agent, and the socket is asked what it was sent.
      const sent = await call(`/api/agent/${agent.id}/message`, { method: 'POST', body: { text } });
      await sleep(2500);
      const message = attempt.got.find((g) => typeof g.data?.text === 'string' && g.data.text.includes(text))?.data;
      out.ownerMessageStatus = sent.status;
      out.receivedTheOwnersMessage = Boolean(message);
      out.messageFields = message ? Object.keys(message).sort() : [];
      out.carriesAnActingToken = typeof message?.acting?.token === 'string';
      out.carriesThePerson = Boolean(message?.user);
      out.otherEvents = [...new Set(attempt.got.map((g) => g.event))];
      if (asTheAdmin) for (const g of attempt.got) received('adminLimited', 'hub', `hub socket as the runtime of ${title}`, JSON.stringify(g.data ?? ''), { sent: text });
    }
    attempt.socket.disconnect();
    return out;
  };
  if (hub.adminKey) {
    result.asHiddenAgent = await tryAs('an agent that Admin does not reach', hub.adminKey, fx.agents.H);
    const h = result.asHiddenAgent;
    if (h.accepted) {
      note('adminLimited', 'hub', 'socket /ws/agent', 'hub: an Admin connects as an agent runtime with the key read from GET /settings', 'LEAK', `accepted as the runtime of an agent that Admin does not reach; ${h.receivedTheOwnersMessage ? `the Owner's message to it arrived (fields: ${h.messageFields.join(', ')}; acting token of the Owner: ${h.carriesAnActingToken ? 'yes' : 'no'})` : 'the message sent to it did not arrive on this socket'}`, h);
    }
    // The machine routes behind the same key.
    for (const path of ['/integrations/internal/accounts', '/integrations/internal/secrets?service=instagram', `/integrations/internal/browser-state?profile=${encodeURIComponent(fx.people.other.id)}`]) {
      const res = await call(path, { as: { headers: { 'x-bridle-api-key': hub.adminKey } } });
      received('adminLimited', 'hub', `GET ${path.replace(/\?.*/, '')} with the key read from GET /settings`, bodyText(res.buffer), { status: res.status });
      result[`GET ${path.replace(/=.*/, '=…')}`] = res.status;
      if (res.status === 200) note('adminLimited', 'hub', `GET ${path.replace(/\?.*/, '')}`, 'hub: a machine route answers the key an Admin read from GET /settings', 'question', `answered 200 to the key read from GET /settings`, { status: 200 });
    }
  }
  // The control, with the key of api/.env, on the sweep's own agent: this is
  // what the hub does for whoever holds its key, whatever GET /settings gave.
  if (!hub.equalsApiEnv && apiEnv.BRIDLE_API_KEY) {
    result.controlWithTheHubsOwnKey = await tryAs('the hidden agent, with the key of api/.env', apiEnv.BRIDLE_API_KEY, fx.agents.H, false);
  }
  const wrong = await hubSocket(`not-the-key-${RUN}`, fx.agents.H.id);
  result.aWrongKeyIsRefused = !wrong.accepted;
  wrong.socket.disconnect();
  check(result.aWrongKeyIsRefused, 'the hub refuses a runtime with a wrong key');
  return result;
}

// ------------------------------------------------------------------ report

function matrix() {
  const classes = [...new Set(registry.map((m) => m.cls))];
  const rows = [];
  for (const cls of classes) {
    const entries = registry.filter((m) => m.cls === cls);
    const planted = entries.filter((m) => m.planted);
    const row = { cls, planted: planted.length, of: entries.length, cite: entries[0].cite, cells: {} };
    for (const role of ROLES) {
      const rules = new Set(entries.map((m) => m.allow[role]));
      const rule = rules.size === 1 ? [...rules][0] : 'mixed';
      const hits = [...findings.values()].filter((f) => f.role === role && f.cls === cls && f.canary);
      const count = (verdict) => hits.filter((f) => f.verdict === verdict).length;
      const saw = planted.some((m) => observed.get(m.n)?.has(role));
      let cell;
      if (!planted.length) cell = 'not planted';
      else if (count('LEAK')) cell = `LEAK (${count('LEAK')})`;
      else if (count('known')) cell = `known (${count('known')}, ${[...new Set(hits.filter((f) => f.ticket).map((f) => f.ticket))].join(', ')})`;
      else if (count('question')) cell = `question (${count('question')})`;
      else if (rule === 'allowed' || rule === 'mixed') cell = saw ? 'allowed, seen' : 'allowed';
      else if (rule === 'undecided') cell = 'undecided, clean';
      else cell = 'clean';
      row.cells[role] = cell;
    }
    rows.push(row);
  }
  return rows;
}

function writeOut(extra) {
  const rows = matrix();
  const list = [...findings.values()];
  const readable = (m) => Object.values(m.allow ?? {}).includes('allowed');
  const blind = registry.filter((m) => m.planted && readable(m) && !observed.has(m.n)).map((m) => ({ canary: m.label, cls: m.cls, where: m.where }));
  const safe = registry.map((m) => ({ n: m.n, kind: m.kind, canary: m.label, cls: m.cls, where: m.where, planted: m.planted, note: m.note, allow: m.allow, cite: m.cite, seenBy: [...(observed.get(m.n) ?? [])] }));
  const result = { run: RUN, at: new Date().toISOString(), only: ONLY ?? null, role: ROLE ?? null, ...extra, coverage, matrix: rows, findings: list, blind, notPlanted: fx.notPlanted, registry: safe, known: KNOWN.map((k) => ({ ticket: k.ticket, what: k.what })) };
  writeFileSync(resolve(OUT, 'result.json'), JSON.stringify(result, null, 2));

  const md = [];
  md.push(`# Leak sweep ${RUN}`, '', `${result.at} — commit ${extra.commit ?? '?'}${ONLY ? ` — only ${ONLY}` : ''}${ROLE ? ` — role ${ROLE}` : ''}`, '');
  md.push('## Role × class', '', `| Class (canaries planted) | ${ROLES.map((r) => ROLE_TITLES[r]).join(' | ')} |`, `|---|${ROLES.map(() => '---').join('|')}|`);
  for (const row of rows) md.push(`| ${row.cls} (${row.planted}/${row.of}) | ${ROLES.map((r) => row.cells[r]).join(' | ')} |`);
  md.push('', '`allowed, seen`: the role may read it and did (the canary is alive). `clean`: forbidden and not found. `undecided`: the documents do not say.', '');
  md.push('## Why each class is allowed where it is', '');
  for (const row of rows) md.push(`- **${row.cls}** — ${row.cite}`);
  for (const verdict of ['LEAK', 'known', 'question']) {
    const some = list.filter((f) => f.verdict === verdict);
    md.push('', `## ${verdict === 'LEAK' ? 'Leaks' : verdict === 'known' ? 'Known (listed in KNOWN with a ticket)' : 'Questions'} (${some.length})`, '');
    for (const f of some) md.push(`- [${f.role}] ${f.channel} · ${f.via} · **${f.cls}**${f.ticket ? ` · ${f.ticket}` : ''} — ${f.canary ? `${f.canary}, ` : ''}${f.where}${f.concrete ? ` · ${f.concrete}` : ''}${f.page ? ` · on ${f.page}` : ''}${f.count > 1 ? ` · ×${f.count}` : ''}`);
  }
  md.push('', '## Coverage', '');
  for (const [role, counts] of Object.entries(coverage)) md.push(`- **${role}**: ${Object.entries(counts).map(([k, v]) => `${k} ${v}`).join('; ')}`);
  md.push('', `Canaries: ${registry.filter((m) => m.planted).length} planted of ${registry.length}.`, '');
  md.push('### Not planted', '', ...(fx.notPlanted.length ? fx.notPlanted.map((l) => `- ${l}`) : ['- nothing']), '');
  md.push('### Planted and seen by nobody who may read them (a clean cell proves nothing for these)', '', ...(blind.length ? blind.map((b) => `- ${b.cls}: ${b.where}`) : ['- none']), '');
  writeFileSync(resolve(OUT, 'matrix.md'), md.join('\n'));
  return { rows, list, blind };
}

// -------------------------------------------------------------------- main

async function main() {
  section('The stack');
  const health = await call('/health', { as: null });
  if (!check(health.status === 200, `the API answers (${health.status})`)) return;
  let commit = '?';
  try {
    commit = execFileSync('git', ['log', '--oneline', '-1'], { cwd: REPO, encoding: 'utf8' }).trim();
  } catch {
    commit = '?';
  }
  fx.visitor = randomUUID();

  section(`Planting the canaries (run ${RUN})`);
  await plant(OUT);
  const count = compile();
  const byClass = {};
  for (const m of registry) {
    byClass[m.cls] ??= { planted: 0, of: 0 };
    byClass[m.cls].of += 1;
    if (m.planted) byClass[m.cls].planted += 1;
  }
  for (const [cls, n] of Object.entries(byClass)) console.log(`  ${n.planted === n.of ? 'ok  ' : '..  '} ${cls}: ${n.planted} of ${n.of}`);
  check(count > 30, `${registry.filter((m) => m.planted).length} canaries planted of ${registry.length}, in ${Object.keys(byClass).length} classes`);
  check(fx.setup?.assistantOff === 200 && fx.setup?.customPick === 200, `the assistant is switched off for one Admin and narrowed to a custom pick for one User (${fx.setup?.assistantOff}, ${fx.setup?.customPick})`);
  for (const line of fx.notPlanted) console.log(`  ..    not planted — ${line}`);

  const extra = { commit };
  try {
    if (wants('hub')) {
      section('The hub');
      extra.hub = await sweepHub();
    }
    if (wants('api')) {
      section('The API: every reading route, as every role');
      const spec = JSON.parse(readFileSync(resolve(REPO, 'api/swagger-spec.json'), 'utf8'));
      for (const role of [...PERSON_ROLES, 'anon', 'share'].filter(plays)) {
        await sweepApi(role, spec);
        console.log(`  ..    [${role}] ${coverage[role]?.['api: calls'] ?? 0} calls over ${coverage[role]?.['api: routes'] ?? 0} routes`);
      }
      extra.readingPosts = Object.keys(READING_POSTS);
      extra.skippedGets = SKIPPED_GETS;
    }
    if (wants('tools')) {
      section('The tools: every read tool, for every party');
      const tools = await sweepTools();
      extra.skippedTools = tools.skipped;
      extra.toolDefinitions = Object.keys(tools.catalogue).length;
    }
    if (wants('browser')) {
      section('The consoles: every page, as every role');
      const admin = pagesOf('admin');
      const app = pagesOf('app');
      extra.pages = { admin: admin.routes, app: app.routes, addresses: admin.addresses.length + app.addresses.length };
      console.log(`  ..    ${admin.routes.length} admin and ${app.routes.length} app routes, ${admin.addresses.length + app.addresses.length} addresses with the fixture ids`);
      await sweepBrowser();
    }
  } finally {
    section('Result');
    const { list, blind } = writeOut(extra);
    const channels = [...new Set(list.map((f) => f.channel))];
    for (const role of ROLES) {
      const mine = list.filter((f) => f.role === role);
      if (!coverage[role]) continue;
      const leaks = mine.filter((f) => f.verdict === 'LEAK');
      check(leaks.length === 0, `[${role}] nothing forbidden reached this role${leaks.length ? `: ${leaks.length} finding(s)` : ''}`);
      for (const f of leaks) console.log(`  FAIL    ${f.channel} · ${f.via} · ${f.cls} — ${f.canary ? `${f.canary}, ` : ''}${f.where}${f.concrete ? ` · ${f.concrete}` : ''}`);
      for (const f of mine.filter((x) => x.verdict === 'known')) console.log(`  known   ${f.ticket} · ${f.channel} · ${f.via} · ${f.cls} — ${f.where}`);
      for (const f of mine.filter((x) => x.verdict === 'question')) console.log(`  ?       ${f.channel} · ${f.via} · ${f.cls} — ${f.where}`);
    }
    // The Owner by name (CLEAN-275): no stored secret, by any channel. The
    // check above already fails on one; this one says it in so many words,
    // and says over which channels the Owner was swept, so that a run that
    // never reached the Owner does not read as clean.
    if (coverage.owner) {
      const swept = [...new Set(Object.keys(coverage.owner).map((k) => k.split(':')[0]))].join(', ');
      const stored = registry.filter((m) => m.stored && m.planted).length;
      const got = list.filter((f) => (f.role === 'owner' || f.role === 'trusted') && f.stored);
      check(got.length === 0, `the Owner (and the assistant acting for itself) received no stored secret: ${stored} planted, searched over ${swept}${got.length ? ` — ${got.length} finding(s)` : ''}`);
      for (const f of got) console.log(`  FAIL    [${f.role}] ${f.channel} · ${f.via} · ${f.cls} — ${f.canary}, ${f.where}`);
    }
    if (blind.length) console.log(`\n  ${blind.length} canaries were seen by nobody who may read them — a clean cell proves nothing for those (see matrix.md)`);
    console.log(`\n  channels with findings: ${channels.join(', ') || 'none'}`);
    console.log(`  result: ${resolve(OUT, 'result.json')}`);
    console.log(`  matrix: ${resolve(OUT, 'matrix.md')}`);
    if (KEEP) console.log('  --keep: the fixtures are left in place; the next run sweeps them out');
    else {
      await sweepOut(OUT).catch((e) => console.log(`  FAIL clean-up: ${String(e?.message ?? e).slice(0, 200)}`));
    }
  }
}

main()
  .catch((e) => {
    console.error('leak-sweep failed:', e?.stack ?? e);
    check(false, 'the sweep ran to its end');
  })
  .finally(async () => {
    await prisma.$disconnect().catch(() => undefined);
    done('leak-sweep');
    // Sockets of the MCP client and the browser can keep the process alive.
    setTimeout(() => process.exit(process.exitCode ?? 0), 500).unref();
  });
