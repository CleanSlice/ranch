// RANCH-8, story 1 (audit §1, owner decision C10): a limited Admin cannot
// create or take over an account wider than themselves.
//
//   node specs/032-agent-user-access/e2e/audit-accounts.mjs [--api-only]
//
// The seeded Admin is limited to access-alpha and access-bravo.
//
//   1. POST /users as that Admin creates an Admin: the new account reaches
//      alpha and bravo only (audit: it reached every ordinary agent);
//   2. the same through create_user, as the assistant acting for them; the
//      answer says only the Owner can give it more;
//   3. the Owner creates an account as before: no lists;
//   4. a password or sign-in email change on an open User (reaches charlie)
//      is refused, and the old password still signs in (audit: it changed);
//      on a User limited to alpha it goes through;
//   5. clearing the lists of an account the Admin created is refused;
//   6. browser: /users/create shows the warning block directly above
//      "Create user" for the limited Admin, at 390 and 1440 px, and not for
//      the Owner. Console errors and failed requests fail the check.
//
// Every account it creates is removed at the end. Needs: API :3333 after
// seed.mjs; admin :3001 for section 6.
import { ADMIN, ADMIN_USER, AGENTS, API, OWNER, WIDTHS, api, arg, check, done, launch, loginAs, section, shot, until, watchedPage } from './lib.mjs';
import { answer, assistantFor, seededIds } from './audit.lib.mjs';

const PREFIX = 'audit-ranch8-';
const created = [];
const people = await seededIds();

async function createAs(who, body) {
  const res = await api('/users', { method: 'POST', as: who, body });
  if (res.body?.id) created.push(res.body.id);
  return res;
}

async function signIn(email, password) {
  const res = await fetch(`${API}/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  const json = await res.json().catch(() => null);
  return { status: res.status, token: (json?.data ?? json)?.accessToken ?? null };
}

const reachedIds = async (token) => {
  const res = await fetch(`${API}/agents`, { headers: { authorization: `Bearer ${token}` } });
  const json = await res.json().catch(() => null);
  const list = json?.data ?? json;
  return (Array.isArray(list) ? list : (list?.items ?? [])).map((a) => a.id);
};

try {
  section('1. POST /users as the limited Admin');
  const shadow = { name: 'Shadow Admin', email: `${PREFIX}shadow@ranch.test`, password: 'Shadow-pass-1', role: 'Admin' };
  const made = await createAs(ADMIN_USER, shadow);
  check(made.status === 201 || made.status === 200, `the Admin may still create an Admin (${made.status})`);
  check(made.body?.agentAccess?.kind === 'only', `audit: the new account is limited, not open (agentAccess.kind = ${made.body?.agentAccess?.kind})`);
  const signed = await signIn(shadow.email, shadow.password);
  check(signed.status < 300 && signed.token, 'the new Admin signs in');
  if (signed.token) {
    const ids = await reachedIds(signed.token);
    check(ids.includes(AGENTS.a.id) && ids.includes(AGENTS.b.id), 'it reaches alpha and bravo');
    check(!ids.includes(AGENTS.c.id), 'audit: it does not reach charlie, which its creator does not');
    const charlie = await fetch(`${API}/agents/${AGENTS.c.id}`, { headers: { authorization: `Bearer ${signed.token}` } });
    check(charlie.status === 404, `audit: GET /agents/<charlie> answers 404 (${charlie.status})`);
  }

  section('2. create_user through the assistant, acting for the limited Admin');
  {
    const mcp = await assistantFor(ADMIN_USER);
    const result = await mcp.call('create_user', { name: 'Shadow Tool', email: `${PREFIX}tool@ranch.test`, password: 'Shadow-pass-2', role: 'Admin' });
    const body = answer(result);
    if (body?.user?.id) created.push(body.user.id);
    check(!result.refused && body?.user?.id, 'the tool creates the account');
    check(body?.agentAccess?.kind === 'only', `audit: the account is limited the same way (${body?.agentAccess?.kind})`);
    check(
      typeof body?.note === 'string' && body.note.includes('This account reaches only the agents you can see. Only the Owner can give it more.'),
      'the answer says only the Owner can give it more',
    );
    check(!result.text.includes(AGENTS.a.name) && !result.text.includes(AGENTS.c.name), 'and names no agent');
    await mcp.close();
  }

  section('3. The Owner creates an account as before');
  {
    const res = await createAs(OWNER, { name: 'Owner made', email: `${PREFIX}owner-made@ranch.test`, password: 'Owner-made-1' });
    check(res.body?.agentAccess?.kind === 'all', `no lists: agentAccess.kind = ${res.body?.agentAccess?.kind}`);
  }

  section('4. A wider account’s password and sign-in email');
  {
    const victim = { name: 'Victim', email: `${PREFIX}victim@ranch.test`, password: 'Victim-pass-1' };
    const v = await createAs(OWNER, victim);
    const id = v.body?.id;
    check(v.body?.agentAccess?.kind === 'all', 'an open User, made by the Owner, reaches charlie');
    const pw = await api(`/users/${id}`, { method: 'PUT', as: ADMIN_USER, body: { password: 'Takeover-pass-1' } });
    check(pw.status === 403, `audit: the limited Admin cannot set its password (${pw.status})`);
    check(
      pw.status !== 403 || String(pw.raw?.message ?? '').includes('This account reaches agents outside your view'),
      'the refusal says why, without naming an agent',
    );
    check(!JSON.stringify(pw.raw ?? '').includes(AGENTS.c.name), 'and names no agent');
    check((await signIn(victim.email, 'Takeover-pass-1')).status === 401, 'audit: the new password does not sign in');
    check((await signIn(victim.email, victim.password)).status < 300, 'the old one still does');
    const em = await api(`/users/${id}`, { method: 'PUT', as: ADMIN_USER, body: { email: `${PREFIX}taken@ranch.test` } });
    check(em.status === 403, `audit: nor its sign-in email (${em.status})`);
    const nm = await api(`/users/${id}`, { method: 'PUT', as: ADMIN_USER, body: { name: 'Victim renamed' } });
    check(nm.status === 200, `its name still changes (${nm.status})`);

    const mcp = await assistantFor(ADMIN_USER);
    const tool = await mcp.call('update_user', { userId: id, password: 'Takeover-pass-2' });
    check(tool.refused && tool.text.includes('This account reaches agents outside your view'), 'audit: update_user refuses the same');
    check((await signIn(victim.email, 'Takeover-pass-2')).status === 401, 'and the password did not change');
    await mcp.close();

    // A User the limited Admin made: within the ceiling, so it goes through.
    const mine = await createAs(ADMIN_USER, { name: 'Mine', email: `${PREFIX}mine@ranch.test`, password: 'Mine-pass-1' });
    const ok = await api(`/users/${mine.body?.id}`, { method: 'PUT', as: ADMIN_USER, body: { password: 'Mine-pass-2' } });
    check(ok.status === 200, `a User within the ceiling gets a new password (${ok.status})`);

    section('5. Widening an account the Admin created');
    const view = (await api(`/users/${mine.body?.id}/agent-access`, { as: ADMIN_USER })).body;
    const widen = await api(`/users/${mine.body?.id}/agent-access`, {
      method: 'PUT',
      as: ADMIN_USER,
      body: { allowed: [], denied: [], confirmOpen: true, version: view?.version ?? null },
    });
    check(widen.status >= 400 && widen.raw?.code === 'ACCESS_EXCEEDS_CEILING', `refused: ${widen.status} ${widen.raw?.code ?? ''}`);
  }

  if (!arg('api-only')) {
    section('6. The new-account form (browser)');
    const browser = await launch();
    try {
      for (const width of WIDTHS) {
        for (const [who, shown] of [
          [ADMIN_USER, true],
          [OWNER, false],
        ]) {
          const { context, page, problems } = await watchedPage(browser, { width, height: width < 800 ? 844 : 900 });
          await loginAs(page, who, ADMIN);
          await page.goto(`${ADMIN}/users/create`, { waitUntil: 'networkidle' });
          await until(async () => (await page.locator('button[type="submit"]').count()) > 0, { timeout: 15000 });
          if (shown) await until(async () => (await page.locator('[data-user-ceiling-warning]').count()) > 0, { timeout: 8000 });
          const block = page.locator('[data-user-ceiling-warning]');
          const count = await block.count();
          const role = who === OWNER ? 'owner' : 'limited-admin';
          check(count === (shown ? 1 : 0), `${width}px ${role}: the warning is ${shown ? 'shown' : 'not shown'}`);
          if (shown && count === 1) {
            const text = ((await block.textContent()) ?? '').replace(/\s+/g, ' ').trim();
            check(text === 'This account will reach only the agents you can see. Only the Owner can give it more.', `${width}px: the copy is the contract's ("${text}")`);
            const boxes = await page.evaluate(() => {
              const warn = document.querySelector('[data-user-ceiling-warning]');
              const button = document.querySelector('button[type="submit"]');
              const a = warn.getBoundingClientRect();
              const b = button.getBoundingClientRect();
              return { warnBottom: a.bottom, buttonTop: b.top, warnWidth: a.width, viewport: window.innerWidth, next: warn.nextElementSibling?.contains(button) ?? false };
            });
            check(boxes.next && boxes.warnBottom <= boxes.buttonTop && boxes.buttonTop - boxes.warnBottom < 40, `${width}px: it sits directly above "Create user"`);
            check(boxes.warnWidth <= boxes.viewport, `${width}px: it fits the width`);
            await block.scrollIntoViewIfNeeded();
          }
          await shot(page, `audit-accounts-${role}-${width}`);
          check(problems.length === 0, `${width}px ${role}: no console error or failed request${problems.length ? `: ${problems.join('; ')}` : ''}`);
          await context.close();
        }
      }
    } finally {
      await browser.close();
    }
  }
} finally {
  for (const id of created) await api(`/users/${id}`, { method: 'DELETE', as: OWNER });
  void people;
}

done('audit-accounts');
