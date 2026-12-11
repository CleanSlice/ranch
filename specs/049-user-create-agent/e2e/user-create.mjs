// RANCH-64 quickstart checks against a running API (default http://localhost:3399).
// Needs the seed of specs/047-template-visibility/e2e/seed.cjs: Ursula (User)
// owns "Ursula numbers", built from the Users template "tpl-anna-users".
// Leaves the database as it found it: the role quota back to 0, Ursula's
// template exceptions cleared, every agent this script made deleted.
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

const code = (r) => JSON.stringify(r.raw ?? '').match(/"(QUOTA_REACHED|NAME_TAKEN|NO_ROOM|NAME_INVALID)"/)?.[1] ?? null;
const owner = await login('owner@example.test');
const anna = await login('anna@example.test');
const ursula = await login('ursula@example.test');
const U = 'u-ursula';
const made = [];

// Start: the role gives 2 agents, Ursula follows the role.
await call(owner, 'PUT', `/users/${U}/template-access`, { added: [], removed: [], agents: 'keep' });
await call(owner, 'DELETE', `/users/${U}/agent-quota`);
await call(owner, 'PUT', '/role-offer/quota', { quota: 2 });

try {
  // 1. The offer.
  let offer = await call(ursula, 'GET', '/me/agent-offer');
  check(
    '1 offer: can create, 1 of 2, the Users template',
    offer.data?.canCreate === true &&
      offer.data?.quota?.quota === 2 &&
      offer.data?.quota?.owned === 1 &&
      (offer.data?.templates ?? []).map((t) => t.id).join() === 'tpl-anna-users',
    JSON.stringify(offer.raw).slice(0, 300),
  );

  // 7. A name one of her agents has.
  const taken = await call(ursula, 'POST', '/me/agents', { templateId: 'tpl-anna-users', name: ' Ursula numbers ' });
  check('7 NAME_TAKEN', taken.status === 409 && code(taken) === 'NAME_TAKEN', `${taken.status} ${JSON.stringify(taken.raw).slice(0, 200)}`);

  // 8. A template that is not offered to her.
  const hidden = await call(ursula, 'POST', '/me/agents', { templateId: 'tpl-anna-admins', name: 'Not mine' });
  check('8 not offered → 404', hidden.status === 404, `${hidden.status}`);

  // A name that is empty after trimming.
  const blank = await call(ursula, 'POST', '/me/agents', { templateId: 'tpl-anna-users', name: '   ' });
  check('blank name → 400', blank.status === 400, `${blank.status}`);

  // 4. Two submits at once with one place left: one is created.
  const pair = await Promise.all([
    call(ursula, 'POST', '/me/agents', { templateId: 'tpl-anna-users', name: 'E2E first' }),
    call(ursula, 'POST', '/me/agents', { templateId: 'tpl-anna-users', name: 'E2E second' }),
  ]);
  for (const r of pair) if (r.status === 201 && r.data?.id) made.push(r.data.id);
  const statuses = pair.map((r) => r.status).sort().join();
  const roomless = pair.some((r) => code(r) === 'NO_ROOM');
  check(
    '4 one created, one QUOTA_REACHED',
    statuses === '201,409' && pair.some((r) => code(r) === 'QUOTA_REACHED'),
    roomless ? 'the cluster answered NO_ROOM: free a slot and rerun' : pair.map((r) => `${r.status} ${code(r)}`).join(' / '),
  );

  // 5. At 2 of 2 the offer is closed.
  offer = await call(ursula, 'GET', '/me/agent-offer');
  check('5 closed at 2 of 2', offer.data?.canCreate === false && offer.data?.reason === 'quota_reached', JSON.stringify(offer.raw).slice(0, 200));

  // Free the place again.
  for (const id of made.splice(0)) await call(owner, 'DELETE', `/agents/${id}`);

  // 6. The template taken away (her agent kept): room, but nothing to build from.
  await call(anna, 'PUT', `/users/${U}/template-access`, { added: [], removed: ['tpl-anna-users'], agents: 'keep' });
  offer = await call(ursula, 'GET', '/me/agent-offer');
  check('6 no templates', offer.data?.canCreate === false && offer.data?.reason === 'no_templates', JSON.stringify(offer.raw).slice(0, 200));
  await call(owner, 'PUT', `/users/${U}/template-access`, { added: [], removed: [], agents: 'keep' });

  // Quota 0 for her alone: creation is not open.
  await call(anna, 'PUT', `/users/${U}/agent-quota`, { quota: 0 });
  offer = await call(ursula, 'GET', '/me/agent-offer');
  check('quota 0 → quota_zero', offer.data?.canCreate === false && offer.data?.reason === 'quota_zero', JSON.stringify(offer.raw).slice(0, 200));
  await call(owner, 'DELETE', `/users/${U}/agent-quota`);

  // 9. An Administrator: no limit, the templates they can see.
  offer = await call(anna, 'GET', '/me/agent-offer');
  const annaIds = (offer.data?.templates ?? []).map((t) => t.id);
  check(
    '9 Admin: no quota, sees her private template',
    offer.data?.canCreate === true && offer.data?.quota === null && annaIds.includes('tpl-anna-private'),
    JSON.stringify(offer.raw).slice(0, 300),
  );
} finally {
  for (const id of made) await call(owner, 'DELETE', `/agents/${id}`);
  await call(owner, 'PUT', `/users/${U}/template-access`, { added: [], removed: [], agents: 'keep' });
  await call(owner, 'DELETE', `/users/${U}/agent-quota`);
  await call(owner, 'PUT', '/role-offer/quota', { quota: 0 });
}

console.log(failures ? `\n${failures} FAILED` : '\nall passed');
process.exitCode = failures ? 1 : 0;
