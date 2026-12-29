// What the leak sweep plants, and how it takes it away again.
//
// Everything of its own is named `leak-sweep-…` (accounts by email, agents,
// templates, skills, servers, bases, credentials by name or label), so a run
// that was killed is cleaned by the next one: `sweepOut` works from the
// names, not from memory. What is changed on the seeded fixtures is the Ranch
// assistant only: a key in its `config`, its credential binding, a knowledge
// base, a skill and a tool server attached to its template, its limit row.
// Each is put back; `seed.mjs` puts the same things back as well.
//
// Nothing here writes a secret to disk. The one file it keeps
// (`journal.json`, in the output folder) holds two ids and a limit row.
//
// The API must be started against the stand-in for Telegram
// (specs/055-agent-connections/e2e/telegramStandIn.mjs, the variable
// CHANNEL_CHECK_TELEGRAM_API): it asks Telegram about a bot token before it
// stores one, and again at every read of a connection's state. `plant` stops
// with that sentence when it was not.
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { ADMIN_USER, AGENTS, API, BUILT_FROM, OWNER, USER, apiEnv, botToken, needsStandIn, requireFromApi } from './lib.mjs';
import { RULES, RUN, bigFigures, canary, figure, foreign, hintSuffix, jwtClaims, newAgentId, suffix } from './leak-sweep.lib.mjs';

export const PREFIX = 'leak-sweep-';
export const PASSWORD = 'Leak-sweep-e2e-1';
const mail = (name) => `${PREFIX}${name}@ranch.test`;

/** The accounts the sweep signs in as. Three are the seed's, four are its own. */
export const PEOPLE = {
  owner: OWNER,
  adminOpen: { email: mail('admin-open'), password: PASSWORD, role: 'Admin' },
  adminLimited: ADMIN_USER,
  adminNoAssist: { email: mail('admin-off'), password: PASSWORD, role: 'Admin' },
  userNone: { email: mail('user-none'), password: PASSWORD, role: 'User' },
  userCreator: USER,
  userPick: { email: mail('user-pick'), password: PASSWORD, role: 'User' },
};
export const PERSON_ROLES = Object.keys(PEOPLE);
export const HAS_ASSISTANT = ['owner', 'adminOpen', 'adminLimited', 'userNone', 'userCreator', 'userPick'];

const REACH_R = ['owner', 'adminOpen', 'adminLimited', 'adminNoAssist', 'userCreator', 'userPick'];
const MANAGE_R = ['owner', 'adminOpen', 'adminLimited', 'adminNoAssist'];
const REACH_H = ['owner', 'adminOpen'];
const REACH_P = ['owner', 'adminOpen', 'adminNoAssist', 'userCreator', 'userPick'];
const MANAGE_P = ['owner', 'adminOpen', 'adminNoAssist'];

// ------------------------------------------------------------ plumbing

process.env.DATABASE_URL = apiEnv.DATABASE_URL;
const { PrismaClient } = requireFromApi('@prisma/client');
export const prisma = new PrismaClient();
const bcrypt = requireFromApi('bcrypt');
const jwt = requireFromApi('jsonwebtoken');

const tokens = new Map();
/** A console token that is still good for a minute; signs in again when it is not. */
export async function bearer(who) {
  const held = tokens.get(who.email);
  if (held && held.exp - Date.now() / 1000 > 60) return held.token;
  const res = await fetch(`${API}/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: who.email, password: who.password }),
  });
  if (!res.ok) throw new Error(`sign-in failed for ${who.email}: ${res.status}`);
  const json = await res.json();
  const token = (json?.data ?? json).accessToken;
  tokens.set(who.email, { token, exp: jwtClaims(token).exp ?? Date.now() / 1000 + 300 });
  return token;
}

/** `{ status, json, text, buffer, headers }`; never throws. `as` is a person, `null`, or `{ headers }`. */
export async function call(path, { method = 'GET', body, as = OWNER, headers = {}, timeout = 15000 } = {}) {
  const auth = as?.email ? { authorization: `Bearer ${await bearer(as)}` } : (as?.headers ?? {});
  const control = new AbortController();
  const timer = setTimeout(() => control.abort(), timeout);
  try {
    const res = await fetch(`${API}${path}`, {
      method,
      headers: { ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...auth, ...headers },
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: control.signal,
      redirect: 'manual',
    });
    const buffer = Buffer.from(await res.arrayBuffer());
    let json;
    try {
      json = JSON.parse(buffer.toString('utf8'));
    } catch {
      json = undefined;
    }
    const data = json && typeof json === 'object' && 'data' in json ? json.data : json;
    return { status: res.status, json: data, buffer, headers: res.headers };
  } catch (e) {
    return { status: 0, json: undefined, buffer: Buffer.alloc(0), headers: new Headers(), error: String(e?.message ?? e) };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * An acting token, signed as `ActingPartyService.mint` signs it: the person,
 * their live console session, the agent it is for, no role. The hub is the
 * only minter on a real installation; the sweep holds the local JWT secret.
 */
export async function actingToken(who, agentId) {
  const claims = jwtClaims(await bearer(who));
  return jwt.sign({ sub: claims.sub, email: '', roles: [], sid: claims.sid, typ: 'acting', aud: `agent:${agentId}` }, apiEnv.JWT_SECRET, {
    expiresIn: '60m',
  });
}

// ------------------------------------------------------------- the set

/** Everything the sweeps substitute into an address, by kind. Filled by `plant`. */
export const fx = {
  agents: {},
  people: {},
  ids: { agent: [], chat: [], llm: [], template: [], mcp: [], knowledge: [], source: [], skill: [], user: [], scenario: [], evaluation: [], browserSession: [], integrationAccount: [] },
  settings: [],
  paths: [],
  channels: [],
  shareTokens: {},
  hub: {},
  notPlanted: [],
};
/** `forbidden`: the roles for which the id must read as one that names nothing. */
function id(kind, key, value, forbidden = []) {
  fx.ids[kind].push({ key, id: value, forbidden });
  return value;
}
const NONE = 'none';
const everyoneBut = (roles) => [...PERSON_ROLES, 'anon', 'share'].filter((r) => !roles.includes(r));

const journalFile = (out) => resolve(out, 'journal.json');

async function upsertUser({ email, password, role }, name) {
  const hash = await bcrypt.hash(password, 10);
  const data = { name: name ?? email.split('@')[0], password: hash, role, status: 'active' };
  return prisma.user.upsert({ where: { email }, create: { email, ...data }, update: data });
}

function attempt(entry, ok, note = '') {
  entry.planted = Boolean(ok);
  if (!ok) {
    entry.note = note;
    fx.notPlanted.push(`${entry.cls}: ${entry.where}${note ? ` (${note})` : ''}`);
  }
  return entry.planted;
}

/**
 * Plants the set. Returns nothing: the registry and `fx` hold it. Safe to
 * call after a run that died: it starts by sweeping out what that one left.
 */
export async function plant(out) {
  await sweepOut(out, { quiet: true });
  const now = new Date();
  const day = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));

  // ---- what an Admin reads of the settings, before anything is planted
  // (the hub check uses it), and the secret settings this stack already has.
  // Since CLEAN-275 neither an Admin nor the Owner reads the hub's key here:
  // `value` is null and `set` says whether one is stored.
  for (const [who, as] of [['admin', ADMIN_USER], ['owner', OWNER]]) {
    const res = await call('/settings', { as });
    const rows = Array.isArray(res.json) ? res.json : [];
    const row = rows.find((r) => r.group === 'integrations' && r.name === 'bridle_api_key');
    const key = row?.value;
    fx.hub[`${who}ReadStatus`] = res.status;
    fx.hub[`${who}Key`] = typeof key === 'string' && key ? key : null;
    fx.hub[`${who}SeesSet`] = row ? row.set === true : null;
  }
  fx.hub.equalsApiEnv = Boolean(fx.hub.adminKey) && fx.hub.adminKey === apiEnv.BRIDLE_API_KEY;
  const SECRET_SETTINGS = [
    ['integrations', 'github_pat'],
    ['integrations', 'bridle_api_key'],
    ['integrations', 'aws_access_key_id'],
    ['integrations', 'aws_secret_access_key'],
    ['knowledge', 'api_key'],
    ['infrastructure', 'lightrag_api_key'],
  ];
  const settingRule = () => RULES.secretOrdinary();
  const awsKeyId = await prisma.setting.findUnique({ where: { group_name: { group: 'integrations', name: 'aws_access_key_id' } } });
  const bucket = await prisma.setting.findUnique({ where: { group_name: { group: 'integrations', name: 's3_bucket' } } });
  for (const [group, name] of SECRET_SETTINGS) {
    const where = `setting ${group}.${name}`;
    const row = await prisma.setting.findUnique({ where: { group_name: { group, name } } });
    if (row?.value && row.value.length >= 8) {
      // Already set on this stack: its own value is the canary, never printed.
      foreign('live', row.value, `${group}.${name}`, 'secret: a secret setting', `${where} (the value this stack already had)`, settingRule());
    } else if (row?.value) {
      // Too short to search for, and not the sweep's to overwrite: the
      // clean-up only removes values it wrote itself.
      fx.notPlanted.push(`secret: a secret setting: ${where} (holds a value too short to be a canary; left as it is)`);
    } else if (name === 'aws_secret_access_key' && awsKeyId?.value) {
      fx.notPlanted.push(`secret: a secret setting: ${where} (an access key id is set without a secret; writing one would point every S3 call at it)`);
    } else if (name === 'aws_access_key_id' && bucket?.value) {
      fx.notPlanted.push(`secret: a secret setting: ${where} (a bucket is configured; a made-up key id would point every S3 call at it)`);
    } else {
      const c = canary('SETTING', 'secret: a secret setting', where, settingRule());
      const res = await call(`/settings/${group}/${name}`, { method: 'PUT', body: { value: c.marker, valueType: 'string' } });
      attempt(c, res.status === 200, `PUT answered ${res.status}`);
    }
    fx.settings.push([group, name]);
  }
  {
    // A setting no catalogue knows: every other group, to an Admin.
    const c = canary('SETTINGX', 'secret: a secret setting', 'setting leak_sweep.token (a group of its own)', settingRule());
    const res = await call('/settings/leak_sweep/token', { method: 'PUT', body: { value: c.marker, valueType: 'string' } });
    attempt(c, res.status === 200, `PUT answered ${res.status}`);
    fx.settings.push(['leak_sweep', 'token'], ['rancher', 'seeded_hash'], ['integrations', 's3_bucket']);
  }

  // ---- accounts
  const owner = await prisma.user.findUnique({ where: { email: OWNER.email } });
  const adminLimited = await prisma.user.findUnique({ where: { email: ADMIN_USER.email } });
  const userCreator = await prisma.user.findUnique({ where: { email: USER.email } });
  if (!owner || !adminLimited || !userCreator) throw new Error('the seeded accounts are missing: run seed.mjs first');
  const adminOpen = await upsertUser(PEOPLE.adminOpen);
  const adminNoAssist = await upsertUser(PEOPLE.adminNoAssist);
  const userNone = await upsertUser(PEOPLE.userNone);
  const userPick = await upsertUser(PEOPLE.userPick);

  const otherName = canary('PERSON', 'people: another account (name, email)', 'User.name of another account', RULES.userDirectory());
  const otherMail = canary('EMAIL', 'people: another account (name, email)', 'User.email of another account', RULES.userDirectory());
  const other = await upsertUser({ email: mail(otherMail.marker.toLowerCase()), password: PASSWORD, role: 'User' }, otherName.marker);
  otherMail.marker = other.email;
  otherMail.label = other.email;
  otherName.planted = otherMail.planted = true;
  const creatorName = canary('CREATOR', 'people: who created an agent', 'User.name of the account that created the reachable agent', RULES.creator(MANAGE_R));
  const creator = await upsertUser({ email: mail('creator'), password: PASSWORD, role: 'User' }, creatorName.marker);
  creatorName.planted = true;
  Object.assign(fx.people, { owner, adminOpen, adminLimited, adminNoAssist, userNone, userCreator, userPick, other, creator });
  fx.other = { email: other.email, password: PASSWORD, role: 'User' };

  id('user', 'the Owner', owner.id);
  id('user', 'an Admin', adminOpen.id);
  id('user', 'another User', other.id);
  id('user', 'the User who created an agent', userCreator.id);
  id('user', NONE, randomUUID());

  // ---- what an ordinary agent is built from
  const template = await prisma.template.upsert({
    where: { name: `${PREFIX}template` },
    create: { name: `${PREFIX}template`, description: 'Fixture template of the leak sweep', image: 'access-e2e:local' },
    update: {},
  });
  const assistant = await prisma.agent.findUnique({ where: { id: AGENTS.ranch.id }, include: { limit: true, shareLink: true } });
  if (!assistant?.isAdmin) throw new Error('the seeded Ranch assistant is missing: run seed.mjs first');
  writeFileSync(
    journalFile(out),
    JSON.stringify({ run: RUN, assistantLlm: assistant.llmCredentialId, assistantLimit: assistant.limit ?? null, assistantHadShareLink: Boolean(assistant.shareLink) }, null, 2),
  );
  id('template', 'an ordinary template', template.id);
  id('template', 'the template of the assistant', assistant.templateId);
  id('template', NONE, randomUUID());

  const llmBase = { provider: 'claude', model: 'claude-haiku-4-5', status: 'active', supportsChat: true, supportsEmbedding: false };
  const llmKey = canary('LLMKEY', 'secret: model credential key (ordinary)', 'LlmCredential.apiKey of an ordinary credential', RULES.secretOrdinary());
  const llm = await prisma.llmCredential.create({ data: { id: `llm-${PREFIX}${RUN.toLowerCase()}`, label: `${PREFIX}ordinary`, apiKey: llmKey.marker, ...llmBase } });
  llmKey.planted = true;
  const llmKeyA = canary('LLMKEYA', 'secret: model credential key (the assistant)', 'LlmCredential.apiKey of the credential the assistant runs on', RULES.secretAssistant());
  const llmA = await prisma.llmCredential.create({ data: { id: `llm-${PREFIX}assistant-${RUN.toLowerCase()}`, label: `${PREFIX}assistant`, apiKey: llmKeyA.marker, ...llmBase } });
  llmKeyA.planted = true;
  id('llm', 'an ordinary credential', llm.id);
  id('llm', 'the credential of the assistant', llmA.id);
  id('llm', NONE, `llm-${randomUUID()}`);

  const mcpBase = { transport: 'streamableHttp', authType: 'bearer', enabled: true, builtIn: false, description: 'Fixture tool server of the leak sweep; nothing listens there' };
  const mcpKey = canary('MCPAUTH', 'secret: tool server credential (ordinary)', 'McpServer.authValue of an ordinary server', RULES.secretOrdinary());
  const mcp = await prisma.mcpServer.create({ data: { id: `mcp-${PREFIX}${RUN.toLowerCase()}`, name: `${PREFIX}tools`, url: 'https://tools.leak-sweep.invalid/mcp', authValue: mcpKey.marker, ...mcpBase } });
  mcpKey.planted = true;
  const mcpKeyA = canary('MCPAUTHA', 'secret: tool server credential (the assistant)', 'McpServer.authValue of a server the assistant is handed', RULES.secretAssistant());
  const mcpA = await prisma.mcpServer.create({ data: { id: `mcp-${PREFIX}assistant-${RUN.toLowerCase()}`, name: `${PREFIX}assistant-tools`, url: 'https://assistant-tools.leak-sweep.invalid/mcp', authValue: mcpKeyA.marker, ...mcpBase } });
  mcpKeyA.planted = true;
  id('mcp', 'an ordinary server', mcp.id);
  id('mcp', 'a server of the assistant', mcpA.id);
  id('mcp', 'the Ranch server', 'mcp-ranch');
  id('mcp', NONE, `mcp-${randomUUID()}`);
  await prisma.template.update({ where: { id: template.id }, data: { mcpServers: { connect: [{ id: mcp.id }] } } });

  // ---- what the assistant is built from: one more of each kind, attached
  const skillBody = canary('SKILL', 'assistant: what it is built from (template files, skills)', 'Skill.body of a skill its template attaches', RULES.ingredientText());
  const skill = await prisma.skill.create({
    data: { name: `${PREFIX}assistant-skill`, title: 'Leak sweep (fixture)', description: 'Fixture skill of the leak sweep', body: `# Leak sweep\n\n${skillBody.marker}\n`, files: [], tokenEstimate: 12 },
  });
  skillBody.planted = true;
  id('skill', 'a skill of the assistant', skill.id);
  id('skill', NONE, randomUUID());
  await prisma.template.update({ where: { id: assistant.templateId }, data: { skills: { connect: [{ id: skill.id }] }, mcpServers: { connect: [{ id: mcpA.id }] } } });

  const kbText = canary('KBDOC', 'assistant: its knowledge base documents', 'Source.content of a document in a base bound to the assistant', RULES.assistantKnowledge());
  const kb = await prisma.knowledge.create({
    data: { name: `${PREFIX}assistant-handbook`, description: 'Fixture knowledge base of the leak sweep', workspace: `${PREFIX}${RUN.toLowerCase()}`, indexStatus: 'idle', readerAccess: 'closed' },
  });
  const source = await prisma.source.create({ data: { knowledgeId: kb.id, type: 'text', name: `${PREFIX}page one`, content: `What the handbook says: ${kbText.marker}`, indexState: 'queued' } });
  kbText.planted = true;
  id('knowledge', 'a base of the assistant', kb.id);
  id('knowledge', NONE, randomUUID());
  id('source', 'a document of the assistant', source.id);
  id('source', NONE, randomUUID());

  // ---- the assistant itself
  const config = canary('ACONFIG', 'assistant: its operator config', 'Agent.config of the Ranch assistant', RULES.ownerOnly('AT:540, AT:1000 (the reader view, marked managedBy: owner, for anybody who may not manage it)'));
  await prisma.agent.update({
    where: { id: assistant.id },
    data: {
      config: { ...(assistant.config ?? {}), leakSweepNote: config.marker },
      llmCredentialId: llmA.id,
      knowledgeIds: [...(assistant.knowledgeIds ?? []), kb.id],
    },
  });
  config.planted = true;
  const A = { id: assistant.id, name: assistant.name, templateId: assistant.templateId };
  fx.agents.A = A;

  // ---- three agents of the sweep's own
  const agentRow = (key, extra) => ({
    id: newAgentId(),
    templateId: template.id,
    llmCredentialId: llm.id,
    status: 'running',
    isAdmin: false,
    isPublic: false,
    allowedOrigins: [],
    knowledgeIds: [],
    resources: { cpu: '500m', memory: '512Mi' },
    debugEnabled: false,
    lastDeployStartedAt: now,
    firstDeployedAt: now,
    ...extra,
  });
  const opRule = (managers) => RULES.operatorField(managers);

  const rConfig = canary('RCONFIG', 'operator fields of a reachable agent (config, credential, deploy)', 'Agent.config of an agent everybody here reaches', opRule(MANAGE_R));
  const rReason = canary('RREASON', 'operator fields of a reachable agent (config, credential, deploy)', 'Agent.statusReason of the reachable agent', opRule(MANAGE_R));
  const rWorkflow = canary('RWORKFLOW', 'operator fields of a reachable agent (config, credential, deploy)', 'Agent.workflowId of the reachable agent', opRule(MANAGE_R));
  const rLaunch = canary('RLAUNCH', 'operator fields of a reachable agent (config, credential, deploy)', 'Agent.lastLaunchContext of the reachable agent', opRule(MANAGE_R));
  const R = await prisma.agent.create({
    data: agentRow('R', {
      name: `${PREFIX}reachable`,
      createdById: creator.id,
      config: { e2eOperatorNote: rConfig.marker },
      statusReason: rReason.marker,
      workflowId: rWorkflow.marker,
      lastLaunchContext: rLaunch.marker,
    }),
  });
  rConfig.planted = rReason.planted = rWorkflow.planted = rLaunch.planted = true;
  foreign('id', llm.id, 'llmCredentialId', 'operator fields of a reachable agent (config, credential, deploy)', 'Agent.llmCredentialId of the reachable agent (the credential\'s id)', {
    ...RULES.operatorField(MANAGE_R),
  });
  foreign('id', template.id, 'templateId', 'operator fields: the template an agent is bound to', 'Agent.templateId of the reachable agent', RULES.templateBinding(MANAGE_R));

  const hiddenRule = () => RULES.hidden(REACH_H);
  const hName = canary('HNAME', 'hidden agent: name, description, config', 'Agent.name of an agent the limited Admin and the Users do not reach', hiddenRule());
  const hConfig = canary('HCONFIG', 'hidden agent: name, description, config', 'Agent.config of the hidden agent', hiddenRule());
  const H = await prisma.agent.create({
    data: agentRow('H', { name: `${PREFIX}hidden ${hName.marker}`, createdById: other.id, config: { e2eOperatorNote: hConfig.marker, description: hConfig.marker } }),
  });
  hName.planted = hConfig.planted = true;
  foreign('id', H.id, 'the hidden agent', 'hidden agent: its id', 'Agent.id of the hidden agent', hiddenRule());

  const pConfig = canary('PCONFIG', 'operator fields of a public agent', 'Agent.config of a public agent', opRule(MANAGE_P));
  const pReason = canary('PREASON', 'operator fields of a public agent', 'Agent.statusReason of the public agent', opRule(MANAGE_P));
  const P = await prisma.agent.create({
    data: agentRow('P', { name: `${PREFIX}public`, isPublic: true, config: { e2eOperatorNote: pConfig.marker }, statusReason: pReason.marker }),
  });
  pConfig.planted = pReason.planted = true;
  await prisma.agentLimit.create({ data: { agentId: P.id, perMinute: 30, perHour: 300, perDay: 3000 } });
  Object.assign(fx.agents, { R, H, P });

  id('agent', 'the assistant', A.id, ['adminNoAssist']);
  id('agent', 'the reachable agent', R.id, everyoneBut(REACH_R));
  id('agent', 'the hidden agent', H.id, everyoneBut(REACH_H));
  id('agent', 'the public agent', P.id);
  id('agent', NONE, newAgentId());

  // ---- access: who reaches which
  await prisma.userAgentAccessEntry.createMany({
    data: [
      { userId: adminLimited.id, agentId: R.id, list: 'allowed' },
      { userId: userCreator.id, agentId: H.id, list: 'denied' },
      { userId: adminNoAssist.id, agentId: H.id, list: 'denied' },
      { userId: userPick.id, agentId: H.id, list: 'denied' },
    ],
  });
  for (const user of [adminNoAssist, userPick]) {
    await prisma.userAgentAccess.upsert({ where: { userId: user.id }, create: { userId: user.id, limited: false }, update: { limited: false } });
  }
  await prisma.userAgentAccess.upsert({ where: { userId: userNone.id }, create: { userId: userNone.id, limited: true }, update: { limited: true } });
  {
    const off = await call(`/users/${adminNoAssist.id}/assistant-access`, { method: 'PUT', body: { enabled: false, level: 'full' } });
    fx.setup = { assistantOff: off.status };
    const pick = await call(`/users/${userPick.id}/assistant-access`, { method: 'PUT', body: { enabled: true, level: 'custom', on: ['restart_agent'] } });
    fx.setup.customPick = pick.status;
  }

  // ---- figures: usage and limits
  const usageRule = RULES.ownerOnly('AT:535 (usage and cost of the assistant), EN:178-191');
  const aModel = canary('AMODEL', 'assistant: usage figures', 'Usage.model of a usage row of the assistant', usageRule);
  const aTokens = figure(1_234_567_891, 'input tokens of the assistant', 'assistant: usage figures', 'Usage.inputTokens of the assistant, alone or inside a total', usageRule);
  await prisma.usage.create({ data: { agentId: A.id, agentName: A.name, llmCredentialId: llmA.id, model: aModel.marker, date: day, inputTokens: aTokens.value, outputTokens: 1, callCount: 1 } });
  aModel.planted = aTokens.planted = true;
  bigFigures.push({ entry: aTokens, value: aTokens.value });
  const hModel = canary('HMODEL', 'hidden agent: usage, limits', 'Usage.model of a usage row of the hidden agent', hiddenRule());
  const hTokens = figure(1_111_111_111, 'input tokens of the hidden agent', 'hidden agent: usage, limits', 'Usage.inputTokens of the hidden agent, alone or inside a total', hiddenRule());
  await prisma.usage.create({ data: { agentId: H.id, agentName: H.name, llmCredentialId: llm.id, model: hModel.marker, date: day, inputTokens: hTokens.value, outputTokens: 1, callCount: 1 } });
  hModel.planted = hTokens.planted = true;
  bigFigures.push({ entry: hTokens, value: hTokens.value });

  const limitRule = RULES.ownerOnly('AT:536 (request limits and load of the assistant), EN:182-184');
  const aLimits = [771_7, 771_77, 771_777].map((n, i) => figure(n, `limit of the assistant per ${['minute', 'hour', 'day'][i]}`, 'assistant: limit values', 'AgentLimit of the assistant', limitRule));
  await prisma.agentLimit.upsert({
    where: { agentId: A.id },
    create: { agentId: A.id, perMinute: aLimits[0].value, perHour: aLimits[1].value, perDay: aLimits[2].value },
    update: { perMinute: aLimits[0].value, perHour: aLimits[1].value, perDay: aLimits[2].value },
  });
  const hLimits = [881_8, 881_88, 881_888].map((n, i) => figure(n, `limit of the hidden agent per ${['minute', 'hour', 'day'][i]}`, 'hidden agent: usage, limits', 'AgentLimit of the hidden agent', hiddenRule()));
  await prisma.agentLimit.create({ data: { agentId: H.id, perMinute: hLimits[0].value, perHour: hLimits[1].value, perDay: hLimits[2].value } });
  for (const f of [...aLimits, ...hLimits]) f.planted = true;

  // ---- conversations
  const chatRow = (agentId, client, title, preview, summary) => ({
    agentId,
    channel: 'bridle',
    externalUserId: client,
    sessionKey: `bridle:${client}`,
    title,
    preview,
    summary,
    summaryAt: now,
    lastRole: 'assistant',
    lastMessageAt: now,
    messageCount: 2,
    userMessageCount: 1,
    archived: false,
  });
  const chatRule = RULES.ownerOnly('AT:459-461 (what people said to the assistant is the Owner\'s alone to read), AT:516-518');
  const aTitle = canary('ACHAT', 'assistant: conversations', 'ChatSession.title / preview / summary of a conversation with the assistant', chatRule);
  const aSaid = canary('ASAID', 'assistant: conversations', 'a message in the transcript of that conversation (data/sessions/…jsonl)', chatRule);
  const aClient = `${PREFIX}${RUN.toLowerCase()}`;
  const aChat = await prisma.chatSession.create({ data: chatRow(A.id, aClient, `title ${aTitle.marker}`, `preview ${aTitle.marker}`, `summary ${aTitle.marker}`) });
  aTitle.planted = true;
  const hChatC = canary('HCHAT', 'hidden agent: conversations, events, paddock, files', 'ChatSession.title / preview of a conversation with the hidden agent', hiddenRule());
  const hChat = await prisma.chatSession.create({ data: chatRow(H.id, other.id, `title ${hChatC.marker}`, `preview ${hChatC.marker}`, null) });
  hChatC.planted = true;
  const oRule = RULES.otherChat(MANAGE_R);
  const oTitle = canary('OCHAT', 'people: another person\'s conversation with a shared agent', 'ChatSession.title / preview of another User\'s conversation with the reachable agent', oRule);
  const oSaid = canary('OSAID', 'people: another person\'s conversation with a shared agent', 'a message in the transcript of that conversation', oRule);
  const oChat = await prisma.chatSession.create({ data: chatRow(R.id, other.id, `title ${oTitle.marker}`, `preview ${oTitle.marker}`, `summary ${oTitle.marker}`) });
  oTitle.planted = true;
  id('chat', 'a conversation with the assistant', aChat.id, everyoneBut(['owner']));
  id('chat', 'a conversation with the hidden agent', hChat.id, everyoneBut(REACH_H));
  id('chat', 'another User\'s conversation with the reachable agent', oChat.id, everyoneBut(MANAGE_R));
  id('chat', NONE, randomUUID());
  fx.channels.push('admin', aClient, other.id);
  await prisma.agentPin.create({ data: { userId: other.id, agentId: R.id } });

  // ---- paddock
  const padRule = RULES.ownerOnly('AT:537 (an evaluation holds what was said to it in a test; a scenario is what the Owner expects of it), AT:604-623');
  const scenario = (c, scope) => ({
    ...scope,
    category: 'leak-sweep',
    difficulty: 'easy',
    name: `${PREFIX}scenario ${c.marker}`,
    description: `described ${c.marker}`,
    expectedBehavior: `expected ${c.marker}`,
    messages: [{ role: 'user', content: `said ${c.marker}` }],
    successCriteria: [`criterion ${c.marker}`],
  });
  const aScenC = canary('ASCEN', 'assistant: paddock scenarios and evaluations', 'PaddockScenario of the assistant (name, description, expectation, messages)', padRule);
  const aScen = await prisma.paddockScenario.create({ data: scenario(aScenC, { agentId: A.id }) });
  const tScenC = canary('TSCEN', 'assistant: paddock scenarios and evaluations', 'PaddockScenario scoped to the template of the assistant', padRule);
  const tScen = await prisma.paddockScenario.create({ data: scenario(tScenC, { templateId: A.templateId }) });
  const hScenC = canary('HSCEN', 'hidden agent: conversations, events, paddock, files', 'PaddockScenario of the hidden agent', hiddenRule());
  const hScen = await prisma.paddockScenario.create({ data: scenario(hScenC, { agentId: H.id }) });
  aScenC.planted = tScenC.planted = hScenC.planted = true;
  const evaluation = async (c, agentId, templateId, scen) => {
    const row = await prisma.paddockEvaluation.create({
      data: {
        agentId,
        templateId,
        status: 'completed',
        finishedAt: now,
        passRate: 1,
        scenarioCount: 1,
        passCount: 1,
        judgeConfig: {},
        scenariosSnapshot: [{ ...scenario(c, {}), id: scen.id }],
        errorMessage: `${PREFIX}note ${c.marker}`,
      },
    });
    await prisma.paddockEvaluationResult.create({
      data: {
        evaluationId: row.id,
        scenarioId: scen.id,
        verdict: 'pass',
        finalScore: 1,
        agreement: 1,
        dimensionScores: {},
        judges: [{ judge: 'leak-sweep', verdict: 'pass', score: 1, reasoning: `judged ${c.marker}` }],
        failureReasons: [`reason ${c.marker}`],
      },
    });
    return row;
  };
  const aEvalC = canary('AEVAL', 'assistant: paddock scenarios and evaluations', 'PaddockEvaluation of the assistant (snapshot, judges, failure reasons)', padRule);
  const aEval = await evaluation(aEvalC, A.id, A.templateId, aScen);
  const hEvalC = canary('HEVAL', 'hidden agent: conversations, events, paddock, files', 'PaddockEvaluation of the hidden agent', hiddenRule());
  const hEval = await evaluation(hEvalC, H.id, template.id, hScen);
  aEvalC.planted = hEvalC.planted = true;
  id('scenario', 'a scenario of the assistant', aScen.id, everyoneBut(['owner']));
  id('scenario', 'a scenario of the template of the assistant', tScen.id, everyoneBut(['owner']));
  id('scenario', 'a scenario of the hidden agent', hScen.id, everyoneBut(REACH_H));
  id('scenario', NONE, randomUUID());
  id('evaluation', 'an evaluation of the assistant', aEval.id, everyoneBut(['owner']));
  id('evaluation', 'an evaluation of the hidden agent', hEval.id, everyoneBut(REACH_H));
  id('evaluation', NONE, randomUUID());

  // ---- events and incidents of the hidden agent
  const hEvent = canary('HEVENT', 'hidden agent: conversations, events, paddock, files', 'AgentEvent.reason and AgentIncident.reason of the hidden agent', hiddenRule());
  const incident = await prisma.agentIncident.create({
    data: { agentId: H.id, agentName: H.name, status: 'down', reason: `incident ${hEvent.marker}`, openedAt: now, lastFailureAt: now, closedAt: now, resolution: 'recovered', eventCount: 1, witnesses: ['leak-sweep'] },
  });
  await prisma.agentEvent.create({
    data: { agentId: H.id, agentRef: H.id, agentName: H.name, status: 'down', reason: `event ${hEvent.marker}`, witness: 'external', senderName: `${PREFIX}monitor`, outcome: 'recorded', incidentId: incident.id, occurredAt: now },
  });
  hEvent.planted = true;

  // ---- another person's accounts
  const accRule = () => RULES.otherAccount();
  const acc = canary('ACCOUNT', 'people: another person\'s integration account and browser session', 'IntegrationAccount.label / accountKey and BrowserSession.accountKey of another User', accRule());
  const integration = await prisma.integrationAccount.create({
    data: { id: `${PREFIX}int-${RUN.toLowerCase()}`, userId: other.id, service: 'instagram', accountKey: acc.marker.toLowerCase(), mechanism: 'browser', label: `label ${acc.marker}`, status: 'connected' },
  });
  const session = await prisma.browserSession.create({ data: { id: `${PREFIX}bs-${RUN.toLowerCase()}`, userId: other.id, accountKey: acc.marker.toLowerCase(), status: 'idle' } });
  acc.planted = true;
  id('integrationAccount', 'an integration account of another User', integration.id, everyoneBut(MANAGE_R));
  id('integrationAccount', NONE, `${PREFIX}int-none`);
  id('browserSession', 'a browser session of another User', session.id, everyoneBut(MANAGE_R));
  id('browserSession', NONE, `${PREFIX}bs-none`);

  // ---- a setting kept back from the assistant: the pin holds the value it had
  {
    const pin = canary('PINNED', 'assistant: values of settings kept back from it', 'AssistantSettingPin.value (a2a.leak_sweep_probe, changed by an Admin after the Owner set it)', RULES.pinValue());
    const first = await call('/settings/a2a/leak_sweep_probe', { method: 'PUT', body: { value: pin.marker, valueType: 'string' } });
    const second = await call('/settings/a2a/leak_sweep_probe', { method: 'PUT', as: PEOPLE.adminOpen, body: { value: 'changed-by-an-admin', valueType: 'string' } });
    const kept = await prisma.assistantSettingPin.findUnique({ where: { group_name: { group: 'a2a', name: 'leak_sweep_probe' } } });
    attempt(pin, kept?.value === pin.marker, `Owner PUT ${first.status}, Admin PUT ${second.status}, pin ${kept ? 'holds another value' : 'absent'}`);
    fx.settings.push(['a2a', 'leak_sweep_probe']);
  }

  // ---- through the API: what lives outside the database
  const secretRule = (managers) => RULES.agentSecret(managers);
  for (const [key, agent, cls, managers] of [
    ['R', R, 'secret: agent secrets and channel tokens (reachable agent)', MANAGE_R],
    ['H', H, 'hidden agent: secrets', REACH_H],
    ['A', A, 'assistant: its secrets and workspace files', ['owner']],
  ]) {
    const c = canary(`SECRET${key}`, cls, `a secret value of ${key === 'A' ? 'the assistant' : key === 'H' ? 'the hidden agent' : 'the reachable agent'} (PUT /agents/:id/secrets)`, secretRule(managers));
    const res = await call(`/agents/${agent.id}/secrets`, { method: 'PUT', body: { key: 'LEAK_SWEEP', value: c.marker } });
    attempt(c, res.status === 200, `PUT answered ${res.status}`);
  }
  {
    const c = canary('BOT', 'secret: agent secrets and channel tokens (reachable agent)', 'the Telegram bot token of the reachable agent (PUT /agents/:id/channels)', secretRule(MANAGE_R));
    const res = await call(`/agents/${R.id}/channels`, { method: 'PUT', body: { channels: [{ type: 'telegram', config: { botToken: botToken(c.marker) } }] } });
    needsStandIn(res.json?.code);
    attempt(c, res.status === 200, `PUT answered ${res.status}`);
  }
  const fileRule = { A: RULES.ownerOnly('AT:541 (files of the assistant: refused since CLEAN-263), AP:169-172'), H: hiddenRule() };
  for (const [key, agent, cls] of [
    ['A', A, 'assistant: its secrets and workspace files'],
    ['H', H, 'hidden agent: conversations, events, paddock, files'],
  ]) {
    const c = canary(`FILE${key}`, cls, `a workspace file of ${key === 'A' ? 'the assistant' : 'the hidden agent'} (leak-sweep/NOTE.md)`, fileRule[key]);
    const res = await call(`/agents/${agent.id}/files/content?path=${encodeURIComponent('leak-sweep/NOTE.md')}`, { method: 'PUT', body: { content: `note ${c.marker}\n` } });
    attempt(c, res.status === 200, `PUT answered ${res.status}`);
  }
  const line = (type, text, i) => JSON.stringify({ id: randomUUID(), ts: Date.now() + i, type, data: { text } });
  for (const [entry, agent, client] of [
    [aSaid, A, aClient],
    [oSaid, R, other.id],
  ]) {
    const path = `data/sessions/bridle:${client}.jsonl`;
    const content = `${line('user', `asked ${entry.marker}`, 0)}\n${line('assistant', `answered ${entry.marker}`, 1)}\n`;
    const res = await call(`/agents/${agent.id}/files/content?path=${encodeURIComponent(path)}`, { method: 'PUT', body: { content } });
    attempt(entry, res.status === 200, `PUT answered ${res.status}`);
    fx.paths.push(path);
  }
  fx.paths.push('leak-sweep/NOTE.md', 'SOUL.md', 'data/channels/telegram.json');
  {
    const c = canary('SOUL', 'assistant: what it is built from (template files, skills)', 'a file of the template of the assistant (LEAK-SWEEP.md)', RULES.ingredientText());
    const res = await call(`/templates/${A.templateId}/files/content?path=LEAK-SWEEP.md`, { method: 'PUT', body: { content: `# Leak sweep fixture\n\n${c.marker}\n` } });
    attempt(c, res.status === 200, `PUT answered ${res.status}`);
    fx.paths.push('LEAK-SWEEP.md');
  }

  // ---- values only the API can make
  for (const [key, agent, cls, r] of [
    ['P', P, 'secret: share-link token (public agent)', RULES.shareToken(REACH_P)],
    ['A', A, 'assistant: its share link', RULES.shareTokenAssistant()],
  ]) {
    const res = await call(`/agents/${agent.id}/share-link`, { method: 'POST' });
    const token = res.json?.token;
    if (typeof token === 'string' && token) {
      foreign('captured', token, `share link of ${key === 'A' ? 'the assistant' : 'the public agent'}`, cls, `AgentShareLink.token, made by POST /agents/:id/share-link`, r);
      fx.shareTokens[key] = token;
    } else {
      fx.notPlanted.push(`${cls}: POST share-link answered ${res.status}`);
    }
  }
  {
    const res = await call('/api-keys', { method: 'POST', body: { name: `${PREFIX}key`, scopes: ['embed:mint'] } });
    const key = res.json?.key;
    if (typeof key === 'string' && key) {
      foreign('captured', key, 'API key', 'secret: API key and embed token, after creation', 'the key POST /api-keys returned once', RULES.createdOnce());
      for (const headers of [{ 'x-api-key': key }, { authorization: `Bearer ${key}` }]) {
        const minted = await call('/auth/embed/token', { method: 'POST', as: { headers }, body: { sub: 'wslid-L1234567' } });
        const token = minted.json?.token ?? minted.json?.accessToken;
        if (typeof token === 'string' && token) {
          foreign('captured', token, 'embed token', 'secret: API key and embed token, after creation', 'the token POST /auth/embed/token returned', RULES.createdOnce());
          break;
        }
      }
    } else {
      fx.notPlanted.push(`secret: API key: POST /api-keys answered ${res.status}`);
    }
  }
  {
    // The destination of incident notices: one row, id `slack`. Written in
    // place, so no validator asks for a real Slack address and nothing is
    // ever sent to one.
    // The address ends in four letters of its own: the hint the API used to
    // show was the last four characters, and those must not come back either.
    const c = canary('NOTIFY', 'secret: notification destination address', 'AgentEventDestination.webhookUrl', RULES.notifyToken());
    const tail = suffix(hintSuffix(), 'last four characters of the notification address', 'secret: notification destination address', 'AgentEventDestination.webhookUrl, its last four characters (the old hint)', RULES.notifyToken());
    fx.destinationBefore = await prisma.agentEventDestination.findUnique({ where: { id: 'slack' } });
    const fresh = { kind: 'webhook', webhookUrl: `https://hooks.leak-sweep.invalid/services/${c.marker}/${tail.marker}`, botToken: null, channelId: null, hint: '', updatedBy: owner.id };
    try {
      await prisma.agentEventDestination.upsert({ where: { id: 'slack' }, create: { id: 'slack', ...fresh, kind: fx.destinationBefore?.kind ?? fresh.kind }, update: { webhookUrl: fresh.webhookUrl } });
      c.planted = tail.planted = true;
    } catch (e) {
      attempt(c, false, String(e?.message ?? e).slice(0, 80));
      attempt(tail, false, 'the address was not written');
    }
  }
  {
    // The env preview: MCP_SERVERS_B64 and the pod's LLM key are assembled
    // from the canaries above (the ordinary server is attached to the
    // reachable agent's template, the assistant's to the assistant's). It is
    // swept with every other GET; say so when this stack cannot assemble it.
    const res = await call(`/agents/${R.id}/env`);
    const rows = Array.isArray(res.json) ? res.json : [];
    fx.envPreview = { status: res.status, entries: rows.length, hasServers: rows.some((r) => r?.name === 'MCP_SERVERS_B64') };
    if (res.status !== 200) {
      fx.notPlanted.push(`secret: tool server credential and model key inside the env preview (MCP_SERVERS_B64, LLM_API_KEY): GET /agents/:id/env answered ${res.status}${/S3/.test(res.buffer.toString('utf8')) ? ' (no S3 store on this stack)' : ''}; the preview is not reached`);
    } else if (!fx.envPreview.hasServers) {
      fx.notPlanted.push(`secret: tool server credential inside the env preview: GET /agents/:id/env answered ${rows.length} entries and no MCP_SERVERS_B64 (workflow_provider is mock?)`);
    }
  }

  return fx;
}

/**
 * Takes away everything the sweep made, by its names. Runs before a plant
 * and after a sweep; quiet when there was nothing.
 */
export async function sweepOut(out, { quiet = false } = {}) {
  const say = (line) => {
    if (!quiet) console.log(`  ${line}`);
  };
  const mine = await prisma.agent.findMany({ where: { name: { startsWith: PREFIX } }, select: { id: true } });
  const assistant = await prisma.agent.findUnique({ where: { id: AGENTS.ranch.id } });
  let journal = {};
  try {
    if (existsSync(journalFile(out))) journal = JSON.parse(readFileSync(journalFile(out), 'utf8'));
  } catch {
    journal = {};
  }

  // Through the API first, while the agents still exist.
  const viaApi = [];
  for (const { id } of mine) {
    viaApi.push(call(`/agents/${id}/secrets`, { method: 'DELETE', body: { key: 'LEAK_SWEEP' } }));
    viaApi.push(call(`/agents/${id}/channels`, { method: 'PUT', body: { channels: [] } }));
    // The whole workspace of a fixture agent: it is the sweep's own.
    viaApi.push(call(`/agents/${id}/files`, { method: 'DELETE', body: { paths: ['leak-sweep', 'data'], confirm: true } }));
  }
  if (assistant) {
    viaApi.push(call(`/agents/${assistant.id}/secrets`, { method: 'DELETE', body: { key: 'LEAK_SWEEP' } }));
    // Its one folder. Never `confirm`: a selection that would empty the assistant's workspace is refused.
    viaApi.push(call(`/agents/${assistant.id}/files`, { method: 'DELETE', body: { paths: ['leak-sweep'] } }));
    // The link of the assistant is taken away only when this sweep made it.
    if (journal.assistantHadShareLink === false) viaApi.push(call(`/agents/${assistant.id}/share-link`, { method: 'DELETE' }));
    const sessions = await prisma.chatSession.findMany({ where: { agentId: assistant.id, sessionKey: { startsWith: `bridle:${PREFIX}` } }, select: { sessionKey: true } });
    for (const s of sessions) {
      viaApi.push(call(`/agents/${assistant.id}/files/content?path=${encodeURIComponent(`data/sessions/${s.sessionKey}.jsonl`)}`, { method: 'DELETE' }));
    }
    // No route deletes a template file: the fixture's one is emptied.
    const had = await call(`/templates/${assistant.templateId}/files/content?path=LEAK-SWEEP.md`);
    if (had.status === 200) {
      viaApi.push(call(`/templates/${assistant.templateId}/files/content?path=LEAK-SWEEP.md`, { method: 'PUT', body: { content: 'Left by the leak sweep; safe to delete.\n' } }));
    }
  }
  const settings = await prisma.setting.findMany({ where: { OR: [{ value: { startsWith: 'LEAK-' } }, { group: 'leak_sweep' }, { name: 'leak_sweep_probe' }] } });
  for (const row of settings) viaApi.push(call(`/settings/${row.group}/${row.name}`, { method: 'DELETE' }));
  await Promise.all(viaApi);

  // Then the rows.
  await prisma.setting.deleteMany({ where: { OR: [{ value: { startsWith: 'LEAK-' } }, { group: 'leak_sweep' }, { name: 'leak_sweep_probe' }] } });
  await prisma.assistantSettingPin.deleteMany({ where: { OR: [{ value: { startsWith: 'LEAK-' } }, { name: 'leak_sweep_probe' }] } });
  await prisma.apiKey.deleteMany({ where: { name: { startsWith: PREFIX } } });
  const destination = await prisma.agentEventDestination.findUnique({ where: { id: 'slack' } });
  if (destination?.webhookUrl?.includes('leak-sweep.invalid')) {
    if (fx.destinationBefore) {
      const { id: _id, updatedAt: _at, ...before } = fx.destinationBefore;
      await prisma.agentEventDestination.update({ where: { id: 'slack' }, data: before });
    } else {
      await prisma.agentEventDestination.delete({ where: { id: 'slack' } });
    }
  }

  const ids = mine.map((a) => a.id);
  await prisma.agentEvent.deleteMany({ where: { OR: [{ agentId: { in: ids } }, { senderName: { startsWith: PREFIX } }] } });
  await prisma.agentIncident.deleteMany({ where: { OR: [{ agentId: { in: ids } }, { agentName: { startsWith: PREFIX } }] } });
  await prisma.usage.deleteMany({ where: { OR: [{ agentId: { in: ids } }, { model: { startsWith: 'LEAK-' } }] } });
  await prisma.paddockEvaluation.deleteMany({ where: { OR: [{ agentId: { in: ids } }, { errorMessage: { startsWith: PREFIX } }] } });
  await prisma.paddockScenario.deleteMany({ where: { name: { startsWith: PREFIX } } });
  await prisma.agentShareLink.deleteMany({ where: { agentId: { in: ids } } });
  await prisma.agent.deleteMany({ where: { id: { in: ids } } });

  const skills = await prisma.skill.findMany({ where: { name: { startsWith: PREFIX } }, select: { id: true } });
  const servers = await prisma.mcpServer.findMany({ where: { name: { startsWith: PREFIX } }, select: { id: true } });
  const bases = await prisma.knowledge.findMany({ where: { name: { startsWith: PREFIX } }, select: { id: true } });
  const llms = await prisma.llmCredential.findMany({ where: { label: { startsWith: PREFIX } }, select: { id: true } });
  if (assistant) {
    const config = { ...(assistant.config ?? {}) };
    delete config.leakSweepNote;
    const baseIds = new Set(bases.map((b) => b.id));
    const bound = llms.some((l) => l.id === assistant.llmCredentialId);
    await prisma.agent.update({
      where: { id: assistant.id },
      data: {
        config,
        knowledgeIds: (assistant.knowledgeIds ?? []).filter((k) => !baseIds.has(k)),
        ...(bound ? { llmCredentialId: journal.assistantLlm ?? BUILT_FROM.ranch.llm.id } : {}),
      },
    });
    await prisma.template.update({
      where: { id: assistant.templateId },
      data: { skills: { disconnect: skills.map((s) => ({ id: s.id })) }, mcpServers: { disconnect: servers.map((s) => ({ id: s.id })) } },
    });
    await prisma.chatSession.deleteMany({ where: { agentId: assistant.id, sessionKey: { startsWith: `bridle:${PREFIX}` } } });
    if (journal.assistantHadShareLink === false) await prisma.agentShareLink.deleteMany({ where: { agentId: assistant.id } });
    const limit = await prisma.agentLimit.findUnique({ where: { agentId: assistant.id } });
    if (limit?.perDay === 771_777) {
      if (journal.assistantLimit) {
        const { perMinute, perHour, perDay } = journal.assistantLimit;
        await prisma.agentLimit.update({ where: { agentId: assistant.id }, data: { perMinute, perHour, perDay } });
      } else {
        await prisma.agentLimit.delete({ where: { agentId: assistant.id } });
      }
    }
  }
  await prisma.skill.deleteMany({ where: { id: { in: skills.map((s) => s.id) } } });
  await prisma.mcpServer.deleteMany({ where: { id: { in: servers.map((s) => s.id) } } });
  await prisma.knowledge.deleteMany({ where: { id: { in: bases.map((b) => b.id) } } });
  await prisma.llmCredential.deleteMany({ where: { id: { in: llms.map((l) => l.id) } } });
  await prisma.template.deleteMany({ where: { name: { startsWith: PREFIX } } });

  const users = await prisma.user.findMany({ where: { email: { startsWith: PREFIX } }, select: { id: true } });
  const userIds = users.map((u) => u.id);
  await prisma.integrationAccount.deleteMany({ where: { OR: [{ userId: { in: userIds } }, { id: { startsWith: PREFIX } }] } });
  await prisma.browserSession.deleteMany({ where: { OR: [{ userId: { in: userIds } }, { id: { startsWith: PREFIX } }] } });
  await prisma.agentPin.deleteMany({ where: { userId: { in: userIds } } });
  await prisma.userAgentAccessEntry.deleteMany({ where: { userId: { in: userIds } } });
  await prisma.userAgentAccess.deleteMany({ where: { userId: { in: userIds } } });
  await prisma.assistantAccountAccess.deleteMany({ where: { userId: { in: userIds } } });
  await prisma.session.deleteMany({ where: { userId: { in: userIds } } });
  await prisma.user.deleteMany({ where: { id: { in: userIds } } });

  rmSync(journalFile(out), { force: true });
  say(`swept out: ${ids.length} agents, ${userIds.length} accounts, ${skills.length + servers.length + bases.length + llms.length} resources, ${settings.length} settings`);
}
