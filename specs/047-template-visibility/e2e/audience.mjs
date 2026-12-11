// RANCH-61 quickstart checks against a running API (default http://localhost:3399).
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
  if (!token) throw new Error(`login ${email}: ${res.status} ${JSON.stringify(json).slice(0, 200)}`);
  return token;
}

async function call(token, method, path, body) {
  const res = await fetch(`${API}${path}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {}
  return { status: res.status, data: json?.data ?? json, raw: json };
}

function check(name, ok, detail = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : ` — ${detail}`}`);
  if (!ok) failures += 1;
}

const ids = (list) => (Array.isArray(list) ? list.map((t) => t.id).sort() : list);

const owner = await login('owner@example.test');
const anna = await login('anna@example.test');
const boris = await login('boris@example.test');

// 1. Old templates are admins, no creator; Boris sees all but Anna's private one.
const borisList = await call(boris, 'GET', '/templates');
check(
  '1 Boris sees own-less list without Anna’s private',
  JSON.stringify(ids(borisList.data)) ===
    JSON.stringify(['tpl-anna-admins', 'tpl-anna-users', 'tpl-old', 'tpl-owner']),
  JSON.stringify(ids(borisList.data)),
);
const old = borisList.data.find((t) => t.id === 'tpl-old');
check('1 old template: admins, no creator', old?.audience === 'admins' && old?.createdBy === null, JSON.stringify(old));

// 2. Anna creates T1, private by default; Boris cannot see it.
const created = await call(anna, 'POST', '/templates', {
  name: `Check ${Date.now()}`,
  description: 'made by the check',
  image: 'ghcr.io/cleanslice/runtime:latest',
});
const t1 = created.data;
check('2 created private, Anna is the creator', t1?.audience === 'private' && t1?.createdByMe === true, JSON.stringify(t1).slice(0, 200));
check('2 Boris gets 404 on it', (await call(boris, 'GET', `/templates/${t1.id}`)).status === 404);

// 3. Raise to admins; Boris sees it with Anna as creator, may not change it.
const raised = await call(anna, 'PUT', `/templates/${t1.id}/audience`, { audience: 'admins' });
check('3 raised to admins', raised.data?.audience === 'admins', JSON.stringify(raised.raw).slice(0, 200));
const borisView = await call(boris, 'GET', `/templates/${t1.id}`);
check('3 Boris sees Anna as creator', borisView.data?.createdBy?.name === 'Anna Kovacs' && borisView.data?.canManage === false, JSON.stringify(borisView.data).slice(0, 200));
const borisPut = await call(boris, 'PUT', `/templates/${t1.id}`, { description: 'boris was here' });
check('3 Boris PUT → 403 TEMPLATE_NOT_YOURS', borisPut.status === 403 && JSON.stringify(borisPut.raw).includes('TEMPLATE_NOT_YOURS'), `${borisPut.status} ${JSON.stringify(borisPut.raw).slice(0, 200)}`);

// 4. Boris cannot build an agent from Anna's private template.
const borisAgent = await call(boris, 'POST', '/agents', { name: 'nope', templateId: 'tpl-anna-private' });
check('4 POST /agents with a hidden template → 404', borisAgent.status === 404, `${borisAgent.status}`);

// 5. The Owner sees everything.
const ownerList = await call(owner, 'GET', '/templates');
check('5 Owner sees Anna’s private', ids(ownerList.data).includes('tpl-anna-private'));
const ownersOwn = ownerList.data.find((t) => t.id === 'tpl-owner');
check('5 Owner’s own is createdByMe', ownersOwn?.createdByMe === true);

// 7. Lowering a users template with a User's agent warns, keeps, or denies.
const lower = await call(anna, 'PUT', '/templates/tpl-anna-users/audience', { audience: 'admins' });
check(
  '7 lowering names Ursula’s agent and saves nothing',
  lower.status === 409 && JSON.stringify(lower.raw).includes('agent-ursula'),
  `${lower.status} ${JSON.stringify(lower.raw).slice(0, 300)}`,
);
const denied = await call(anna, 'PUT', '/templates/tpl-anna-users/audience', { audience: 'admins', agents: 'deny' });
check('7 deny saves the audience', denied.data?.audience === 'admins', `${denied.status} ${JSON.stringify(denied.raw).slice(0, 300)}`);
const access = await call(owner, 'GET', '/users/u-ursula/agent-access');
check('7 Ursula has the agent denied', JSON.stringify(access.raw).includes('agent-ursula') && JSON.stringify(access.raw).includes('denied'), JSON.stringify(access.raw).slice(0, 300));
// Put it back for the browser checks.
await call(owner, 'PUT', '/templates/tpl-anna-users/audience', { audience: 'users' });

// 10. A name taken by an invisible template says only that.
const dup = await call(boris, 'POST', '/templates', {
  name: 'Research draft',
  description: 'x',
  image: 'ghcr.io/cleanslice/runtime:latest',
});
check('10 duplicate name refused without detail', dup.status >= 400 && !JSON.stringify(dup.raw).includes('anna'), `${dup.status} ${JSON.stringify(dup.raw).slice(0, 200)}`);

// Clean up T1.
await call(anna, 'DELETE', `/templates/${t1.id}`);
console.log(failures ? `\n${failures} FAILED` : '\nall passed');
process.exitCode = failures ? 1 : 0;
