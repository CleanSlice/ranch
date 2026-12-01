// RANCH-8, story 5 (owner decision C11): nobody but the Owner connects a
// tool-server account for someone else, and on the Ranch assistant nobody
// but the Owner connects one at all.
//
//   node specs/032-agent-user-access/e2e/audit-signin.mjs
//
// A fixture tool server with authType oauth whose address does not answer:
// a start that passes the rule fails later, at discovery, which is how this
// script tells "allowed" from "refused" without a real provider.
//
//   1. start_mcp_oauth on the assistant as an Admin who has it, for the
//      Owner, for themselves and agent-wide: `owner_only` (audit: let
//      through);
//   2. as the limited Admin on bravo: for another person refused, for
//      themselves and agent-wide let through;
//   3. as the Owner on the assistant, for anybody: let through;
//   4. the runtime route on the assistant: a User's subject 403, the Owner's
//      `admin` let through;
//   5. a state started by the limited Admin for themselves on bravo, then
//      the Admin is demoted: the callback refuses it and the state is gone.
//
// Needs: API :3333 after seed.mjs.
import { ADMIN_USER, AGENTS, API, OWNER, api, apiEnv, check, done, requireFromApi, section } from './lib.mjs';
import { answer, assistantFor, seededIds } from './audit.lib.mjs';

process.env.DATABASE_URL = apiEnv.DATABASE_URL;
const { PrismaClient } = requireFromApi('@prisma/client');
const prisma = new PrismaClient();

const SERVER = { id: 'mcp-audit-ranch8-oauth', name: 'audit-ranch8-oauth', url: 'https://oauth.audit-ranch8.invalid/mcp' };
const OWNER_ONLY = `${AGENTS.ranch.name} is the Ranch assistant. Only the Owner can restart, stop or change it.`;
const NOT_YOURS = 'You can connect only your own account, or the agent-wide connection of an agent you manage. Only the Owner connects an account for another person.';
const ids = await seededIds();

await prisma.mcpServer.upsert({
  where: { id: SERVER.id },
  create: { ...SERVER, description: 'RANCH-8 fixture; nothing listens there', transport: 'streamableHttp', authType: 'oauth', enabled: true, builtIn: false },
  update: { url: SERVER.url, authType: 'oauth' },
});

/** Past the rule: whatever the answer is, it is not one of the two refusals. */
const passedRule = (r) => !r.text.includes(OWNER_ONLY) && !r.text.includes(NOT_YOURS) && !/not found/i.test(answer(r)?.error ?? '');

try {
  section('1. An Admin on the Ranch assistant');
  {
    const mcp = await assistantFor(ADMIN_USER);
    // The seeded Admin's lists leave the assistant to its own switch, which
    // is on for Admins by default.
    for (const [label, subject] of [
      ['for the Owner', 'admin'],
      ['for themselves', ids.admin],
      ['agent-wide', undefined],
    ]) {
      const r = await mcp.call('start_mcp_oauth', { serverId: SERVER.id, agentId: AGENTS.ranch.id, ...(subject ? { subject } : {}) });
      check(answer(r)?.reason === 'owner_only' && answer(r)?.error === OWNER_ONLY, `audit: ${label} — refused, only the Owner (${r.text.slice(0, 120)})`);
    }
    section('2. The limited Admin on bravo');
    const other = await mcp.call('start_mcp_oauth', { serverId: SERVER.id, agentId: AGENTS.b.id, subject: ids.user });
    check(other.refused && other.text.includes(NOT_YOURS), `audit: for another person — refused (${other.text.slice(0, 120)})`);
    const own = await mcp.call('start_mcp_oauth', { serverId: SERVER.id, agentId: AGENTS.b.id, subject: ids.admin });
    check(passedRule(own), `for themselves — let through (${own.text.slice(0, 120)})`);
    const wide = await mcp.call('start_mcp_oauth', { serverId: SERVER.id, agentId: AGENTS.b.id });
    check(passedRule(wide), `agent-wide — let through (${wide.text.slice(0, 120)})`);
    await mcp.close();
  }

  section('3. The Owner');
  {
    const mcp = await assistantFor(OWNER);
    for (const subject of ['admin', ids.user, undefined]) {
      const r = await mcp.call('start_mcp_oauth', { serverId: SERVER.id, agentId: AGENTS.ranch.id, ...(subject ? { subject } : {}) });
      check(passedRule(r), `on the assistant, ${subject ?? 'agent-wide'} — let through (${r.text.slice(0, 100)})`);
    }
    await mcp.close();
  }

  section('4. The runtime route on the assistant');
  {
    const start = (subject) =>
      fetch(`${API}/mcp-servers/${SERVER.id}/oauth/start`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-bridle-api-key': apiEnv.BRIDLE_API_KEY },
        body: JSON.stringify({ agentId: AGENTS.ranch.id, ...(subject ? { subject } : {}) }),
      }).then(async (res) => ({ status: res.status, text: await res.text() }));
    const user = await start(ids.user);
    check(user.status === 403, `audit: a User's subject — 403 (${user.status})`);
    const none = await start(undefined);
    check(none.status === 403, `no subject (agent-wide) — 403 (${none.status})`);
    const owner = await start('admin');
    check(owner.status !== 403, `the Owner's own channel — let through (${owner.status})`);
    const ownerId = await start(ids.owner);
    check(ownerId.status !== 403, `the Owner's account id — let through (${ownerId.status})`);
    const bravo = await fetch(`${API}/mcp-servers/${SERVER.id}/oauth/start`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-bridle-api-key': apiEnv.BRIDLE_API_KEY },
      body: JSON.stringify({ agentId: AGENTS.b.id, subject: ids.user }),
    });
    check(bravo.status !== 403, `another agent, a person's own subject — as before (${bravo.status})`);
  }

  section('5. The callback re-checks who started it');
  {
    const state = `audit-ranch8-${Date.now()}`;
    await prisma.mcpOauthState.create({
      data: { state, mcpServerId: SERVER.id, agentId: AGENTS.b.id, codeVerifier: 'audit-verifier', subject: ids.admin, startedById: ids.admin, startedVia: 'tool' },
    });
    check((await api(`/users/${ids.admin}/role`, { method: 'PUT', as: OWNER, body: { role: 'User' } })).status === 200, 'the Owner demotes the Admin who started it');
    try {
      const res = await fetch(`${API}/mcp-servers/${SERVER.id}/oauth/callback?code=dummy&state=${encodeURIComponent(state)}`);
      const page = await res.text();
      check(res.status === 400 && page.includes('Connection failed'), `the callback fails (${res.status})`);
      check(page.includes('The account that started this sign-in may no longer connect it.'), 'audit: because the starter may not start it any more, not because of the provider');
      check((await prisma.mcpOauthState.count({ where: { state } })) === 0, 'and the state is gone');
    } finally {
      check((await api(`/users/${ids.admin}/role`, { method: 'PUT', as: OWNER, body: { role: 'Admin' } })).status === 200, 'the Admin is an Admin again');
    }
  }
} finally {
  await prisma.mcpOauthState.deleteMany({ where: { mcpServerId: SERVER.id } });
  await prisma.mcpServer.deleteMany({ where: { id: SERVER.id } });
  await prisma.$disconnect();
}

done('audit-signin');
