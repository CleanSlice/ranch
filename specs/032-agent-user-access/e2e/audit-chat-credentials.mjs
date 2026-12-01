// RANCH-8, story 2 (audit §3, purpose token as a chat identity): only a real
// sign-in speaks as a person in chat.
//
//   node specs/032-agent-user-access/e2e/audit-chat-credentials.mjs
//
// P is the seeded first User, whose lists deny access-alpha. For P the
// script holds each purpose token the API issues: the browser-view (VNC)
// link token, old shape and new, the browser extension token, the
// integration extension token (the Owner's) and a single-file open link.
//
//   1. each one on P's transcript with alpha (hidden from P), on reset,
//      archive and send, and at the /ws/client handshake: refused as an
//      invalid credential (audit: accepted, alpha's transcript included);
//   2. P's console session still works on bravo and is refused on alpha;
//   3. each purpose token still does its own job (or gets as far as the
//      storage, which this stack does not have);
//   4. disabling P closes P's open chat socket at once, and P's still-valid
//      console token is refused on the chat routes until P is enabled again.
//
// Needs: API :3333 after seed.mjs, the fake runtime.
import { AGENTS, API, OWNER, USER, api, check, done, fake, requireFromApi, section, sleep, tokenFor, until } from './lib.mjs';
import { claimsOf, seededIds, sign, withBearer } from './audit.lib.mjs';

const { io } = requireFromApi('socket.io-client');
const people = await seededIds();
const P = people.user;
const ALPHA = AGENTS.a.id;
const BRAVO = AGENTS.b.id;

/** The /ws/client handshake with one token: 'welcome', an error code, or 'closed'. */
function handshake(token, agentId) {
  return new Promise((resolveIt) => {
    const socket = io(`${API}/ws/client`, { auth: { token, agentId }, transports: ['websocket'], reconnection: false, forceNew: true });
    const finish = (outcome) => {
      clearTimeout(timer);
      resolveIt({ outcome, socket });
    };
    const timer = setTimeout(() => finish('timeout'), 6000);
    socket.on('welcome', () => finish('welcome'));
    socket.on('bridle_error', (e) => finish(e?.code ?? 'error'));
    socket.on('connect_error', (e) => finish(`connect_error:${e?.message ?? ''}`));
    socket.on('disconnect', () => finish('closed'));
  });
}

const console_ = await tokenFor(USER);
const sid = claimsOf(console_).sid;

const purpose = {};
purpose['VNC link (before the fix: no typ)'] = sign({ sub: P, sid: 'bs-audit-1', scope: 'browser:vnc' });
purpose['VNC link (typ vnc)'] = sign({ sub: P, sid: 'bs-audit-1', scope: 'browser:vnc', typ: 'vnc' });
{
  const res = await api('/browser/extension/token', { method: 'POST', as: USER, body: { agentId: BRAVO, ttlDays: 1 } });
  check(res.status < 300 && typeof res.body?.token === 'string', `P mints a browser extension token for bravo (${res.status})`);
  purpose['browser extension'] = res.body?.token;
}
{
  const res = await api('/integrations/extension/token', { method: 'POST', as: OWNER, body: { ttlDays: 1 } });
  check(res.status < 300 && typeof res.body?.token === 'string', `the Owner mints an integration extension token (${res.status})`);
  purpose['integration extension (the Owner’s)'] = res.body?.token;
}
{
  const res = await api(`/agents/${BRAVO}/files/open-link`, { method: 'POST', as: OWNER, body: { path: 'notes.md' } });
  check(res.status < 300 && typeof res.body?.url === 'string', `the Owner mints an open link for bravo's notes.md (${res.status})`);
  purpose['single-file open link'] = res.body?.url ? new URL(res.body.url, API).searchParams.get('token') : null;
}
void sid;

section('1. Purpose tokens on the chat paths');
for (const [name, token] of Object.entries(purpose)) {
  if (!token) {
    check(false, `${name}: not minted`);
    continue;
  }
  // The channel the token's `sub` would be as a chat identity: the person's
  // own conversation, which is what the audit read with it.
  const channel = claimsOf(token).sub ?? P;
  const read = await withBearer(`/api/agent/${ALPHA}/transcript?channel=${encodeURIComponent(channel)}`, token);
  check(read.status === 401, `audit: ${name} cannot read a transcript on alpha (${read.status})`);
  const wipe = await withBearer(`/api/agent/${ALPHA}/transcript?channel=${encodeURIComponent(channel)}`, token, { method: 'DELETE' });
  check(wipe.status === 401, `${name}: cannot reset it (${wipe.status})`);
  const archive = await withBearer(`/api/agent/${ALPHA}/transcript/archive?channel=${encodeURIComponent(channel)}`, token, { method: 'POST' });
  check(archive.status === 401, `${name}: cannot archive it (${archive.status})`);
  await fake.reset();
  const send = await withBearer(`/api/agent/${ALPHA}/message`, token, { method: 'POST', body: { text: 'audit: purpose token speaking' } });
  check(send.status === 401, `${name}: cannot send as the person (${send.status})`);
  await sleep(300);
  const got = await fake.received(ALPHA);
  check(!got.some((m) => m?.text === 'audit: purpose token speaking'), `${name}: nothing reached the agent`);
  const hs = await handshake(token, ALPHA);
  hs.socket.close();
  check(hs.outcome !== 'welcome', `${name}: the live stream refuses it (${hs.outcome})`);
}

section('2. P’s own console session');
{
  const bravo = await withBearer(`/api/agent/${BRAVO}/transcript?channel=${encodeURIComponent(P)}`, console_);
  check(bravo.status !== 401 && bravo.status !== 404 && bravo.status !== 403, `works on bravo, which P reaches (${bravo.status})`);
  const alpha = await withBearer(`/api/agent/${ALPHA}/transcript?channel=${encodeURIComponent(P)}`, console_);
  check(alpha.status === 404, `is refused on alpha as before (${alpha.status})`);
  const hs = await handshake(console_, BRAVO);
  hs.socket.close();
  check(hs.outcome === 'welcome', `the live stream opens on bravo (${hs.outcome})`);
}

section('3. Each purpose token still does its own job');
{
  const ext = await withBearer('/browser/extension/import-state', purpose['browser extension'], { method: 'POST', body: { profile: 'audit-ranch8', cookies: [] } });
  check(ext.status !== 401 && ext.status !== 404, `the browser extension imports for bravo, or gets as far as the storage (${ext.status})`);
  const integ = await withBearer('/integrations/extension/import-state', purpose['integration extension (the Owner’s)'], {
    method: 'POST',
    body: { integration: 'instagram', profile: 'audit-ranch8', cookies: [] },
  });
  check(integ.status !== 401, `the integration extension is let through its own endpoint (${integ.status})`);
  const raw = await withBearer(`/agents/${BRAVO}/files/raw?token=${encodeURIComponent(purpose['single-file open link'] ?? '')}`, null);
  check(raw.status !== 401, `the open link opens its file, or gets as far as the storage (${raw.status})`);
  const vnc = await withBearer(`/api/agent/${BRAVO}/health`, purpose['VNC link (typ vnc)']);
  check(vnc.status === 401 || vnc.status === 200, `the VNC token is the proxy's: on a chat route it proves nothing (${vnc.status})`);
}

section('4. A disabled account');
{
  const open = await handshake(console_, BRAVO);
  check(open.outcome === 'welcome', `P has a chat socket open on bravo (${open.outcome})`);
  let closed = false;
  open.socket.on('disconnect', () => {
    closed = true;
  });
  const off = await api(`/users/${P}`, { method: 'PUT', as: OWNER, body: { status: 'disabled' } });
  check(off.status === 200, `the Owner disables P (${off.status})`);
  try {
    check(Boolean(await until(() => closed, { timeout: 5000 })), 'audit: P’s socket is closed at once');
    const read = await withBearer(`/api/agent/${BRAVO}/transcript?channel=${encodeURIComponent(P)}`, console_);
    check(read.status === 404, `audit: P’s still-valid console token is refused on the transcript (${read.status})`);
    const send = await withBearer(`/api/agent/${BRAVO}/message`, console_, { method: 'POST', body: { text: 'audit: disabled' } });
    check(send.status === 404, `and on send (${send.status})`);
    const hs = await handshake(console_, BRAVO);
    hs.socket.close();
    check(hs.outcome !== 'welcome', `and at the handshake (${hs.outcome})`);
  } finally {
    open.socket.close();
    const on = await api(`/users/${P}`, { method: 'PUT', as: OWNER, body: { status: 'active' } });
    check(on.status === 200, `P is enabled again (${on.status})`);
  }
  const back = await withBearer(`/api/agent/${BRAVO}/transcript?channel=${encodeURIComponent(P)}`, console_);
  check(back.status !== 401 && back.status !== 404, `and chats again with the same session (${back.status})`);
}

done('audit-chat-credentials');
