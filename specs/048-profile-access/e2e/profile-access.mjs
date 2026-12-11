// RANCH-62 quickstart checks against a running API (default http://localhost:3399).
// Needs the seed of specs/047-template-visibility/e2e/seed.cjs (Owner, Anna and
// Boris as Administrators, Ursula as User, templates of every audience, and
// Ursula's agent built from the Users template "tpl-anna-users").
const API = process.env.API ?? 'http://localhost:3399';
const PASSWORD = 'Check-047-pass';
let failures = 0;

async function login(email) {
  const res = await fetch(`${API}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password: PASSWORD }),
  });
  const json = await res.json();
  const token = json?.data?.accessToken ?? json?.accessToken;
  if (!token) throw new Error(`login ${email}: ${res.status}`);
  return token;
}

async function call(token, method, path, body) {
  const res = await fetch(`${API}${path}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  let json = null;
  try {
    json = JSON.parse(await res.text());
  } catch {}
  return { status: res.status, data: json?.data ?? json, raw: json };
}

function check(name, ok, detail = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : ` — ${detail}`}`);
  if (!ok) failures += 1;
}

const ids = (rows) => (rows ?? []).map((r) => r.id).sort();
const owner = await login('owner@example.test');
const anna = await login('anna@example.test');
const boris = await login('boris@example.test');
const U = 'u-ursula';

// Start clean.
await call(owner, 'PUT', `/users/${U}/template-access`, { added: [], removed: [], agents: 'keep' });
await call(owner, 'DELETE', `/users/${U}/agent-quota`);
await call(owner, 'PUT', '/role-offer/quota', { quota: 0 });

// 1. Follows the role: the Users templates.
let view = await call(anna, 'GET', `/users/${U}/template-access`);
check('1 follows the role', view.data?.followsRole === true && ids(view.data.templates).join() === 'tpl-anna-users', JSON.stringify(view.raw).slice(0, 200));
let quota = await call(anna, 'GET', `/users/${U}/agent-quota`);
check('1 quota 0 from the role', quota.data?.quota === 0 && quota.data?.source === 'role', JSON.stringify(quota.raw));

// 2. Add an Administrators template.
view = await call(anna, 'PUT', `/users/${U}/template-access`, { added: ['tpl-anna-admins'], removed: [], version: view.data.version });
check('2 adds a template', ids(view.data?.templates).join() === 'tpl-anna-admins,tpl-anna-users', JSON.stringify(view.raw).slice(0, 200));

// 3. A private template of someone else is not offered and answers 404.
const hidden = await call(boris, 'PUT', `/users/${U}/template-access`, { added: ['tpl-anna-private'], removed: [] });
check('3 hidden template → 404', hidden.status === 404, `${hidden.status}`);

// 4/5. Taking away the template Ursula built an agent from asks first.
const ask = await call(anna, 'PUT', `/users/${U}/template-access`, { added: ['tpl-anna-admins'], removed: ['tpl-anna-users'] });
check('4 asks, naming the agent', ask.status === 409 && JSON.stringify(ask.raw).includes('agent-ursula'), `${ask.status} ${JSON.stringify(ask.raw).slice(0, 200)}`);
const keep = await call(anna, 'PUT', `/users/${U}/template-access`, { added: ['tpl-anna-admins'], removed: ['tpl-anna-users'], agents: 'keep' });
check('4 keep saves', keep.status === 200 && ids(keep.data?.removed).join() === 'tpl-anna-users', `${keep.status}`);

// 7. The Owner sets the role's quota; Ursula follows it.
const offer = await call(owner, 'PUT', '/role-offer/quota', { quota: 2 });
check('7 role quota 2', offer.data?.quota === 2, JSON.stringify(offer.raw).slice(0, 200));
quota = await call(anna, 'GET', `/users/${U}/agent-quota`);
check('7 Ursula follows it', quota.data?.quota === 2 && quota.data?.owned === 1, JSON.stringify(quota.raw));

// 8. A quota below what she owns is saved and says by how much.
quota = await call(anna, 'PUT', `/users/${U}/agent-quota`, { quota: 0 });
check('8 own quota 0, over by 1', quota.data?.quota === 0 && quota.data?.source === 'user' && quota.data?.over === 1, JSON.stringify(quota.raw));

// 9. The Owner sees who differs from the role.
const differ = await call(owner, 'GET', '/role-offer');
const row = (differ.data?.differing ?? []).find((d) => d.id === U);
check('9 Ursula differs', !!row && row.quota === 0 && row.added === 1 && row.removed === 1, JSON.stringify(differ.raw).slice(0, 300));

// 10. An Administrator cannot read the role's card.
check('10 Admin GET /role-offer → 403', (await call(anna, 'GET', '/role-offer')).status === 403);

// An Administrator's account has no exceptions.
check('Admin target refused', (await call(owner, 'GET', '/users/u-boris/template-access')).status === 403);

// Back to the start, for the browser checks.
await call(owner, 'PUT', `/users/${U}/template-access`, { added: [], removed: [], agents: 'keep' });
await call(owner, 'DELETE', `/users/${U}/agent-quota`);
console.log(failures ? `\n${failures} FAILED` : '\nall passed');
process.exitCode = failures ? 1 : 0;
