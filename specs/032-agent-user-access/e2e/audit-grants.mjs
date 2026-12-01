// RANCH-8, story 4 (owner decision C10): an ability a limited Admin ticks
// for a User works only on agents that Admin reaches today.
//
//   node specs/032-agent-user-access/e2e/audit-grants.mjs [--api-only]
//
// The seeded Admin is limited to access-alpha and access-bravo; the second
// User is open (alpha, bravo, charlie). The ability is `get_agent_status`,
// which reads and changes nothing.
//
//   1. the Admin ticks it for the second User; through the assistant the
//      User uses it on alpha (works) and on charlie (refused, `not_covered`,
//      naming the ability and the agent, never the Admin) — audit: it worked
//      on charlie;
//   2. the Owner saves the same pick: charlie works;
//   3. the Admin's pick again; the Owner narrows the Admin to bravo: alpha
//      is refused now (the Admin's ceiling at the time of use);
//   4. the Owner demotes the Admin to User: every agent is refused;
//   5. browser: the account's assistant row and the custom-pick sheet say
//      "Abilities you tick here work only on agents you can see." to the
//      limited Admin at 390 and 1440 px, and nothing to the Owner.
//
// Everything is put back at the end. Needs: API :3333 after seed.mjs;
// admin :3001 for section 5.
import { ADMIN, ADMIN_USER, AGENTS, OWNER, USER2, WIDTHS, api, arg, check, done, launch, loginAs, rememberAssistantAccess, section, shot, sleep, until, watchedPage } from './lib.mjs';
import { answer, assistantFor, limitAdminTo, restoreAdminLists, seededIds } from './audit.lib.mjs';

const ABILITY = 'get_agent_status';
const NOTE = 'Abilities you tick here work only on agents you can see.';
const ids = await seededIds();
const putBack = await rememberAssistantAccess();

const pick = (who) =>
  api(`/users/${ids.user2}/assistant-access`, {
    method: 'PUT',
    as: who,
    body: { enabled: true, level: 'custom', on: [ABILITY] },
  });

async function useOn(agentId) {
  const mcp = await assistantFor(USER2);
  try {
    const result = await mcp.call(ABILITY, { id: agentId });
    const body = answer(result);
    return {
      text: result.text,
      notCovered: body?.reason === 'not_covered',
      notFound: /not found/i.test(body?.error ?? result.text),
      works: !result.refused && body?.id === agentId,
      body,
    };
  } finally {
    await mcp.close();
  }
}

try {
  section('1. A pick ticked by the limited Admin');
  const set = await pick(ADMIN_USER);
  check(set.status === 200, `the Admin ticks ${ABILITY} for the second User (${set.status})`);
  const alpha = await useOn(AGENTS.a.id);
  check(alpha.works, `it works on alpha, which both reach${alpha.works ? '' : `: ${alpha.text.slice(0, 160)}`}`);
  const charlie = await useOn(AGENTS.c.id);
  check(charlie.notCovered, `audit: it is refused on charlie, which the Admin does not reach (${charlie.text.slice(0, 160)})`);
  check(
    charlie.body?.error === `Show live status and metrics through the assistant does not cover agent «${AGENTS.c.name}». Ask the Owner.`,
    'the refusal names the ability and the agent',
  );
  check(!charlie.text.includes(ADMIN_USER.email) && !/admin/i.test(charlie.body?.error ?? ''), 'and never the Admin, nor what they reach');

  section('2. The Owner saves the same pick');
  check((await pick(OWNER)).status === 200, 'the Owner saves it');
  check((await useOn(AGENTS.c.id)).works, 'charlie works now');

  section('3. The Admin’s ceiling at the time of use');
  check((await pick(ADMIN_USER)).status === 200, 'the Admin saves it again: it is the Admin’s pick');
  check((await useOn(AGENTS.a.id)).works, 'alpha works');
  check((await limitAdminTo(ids.admin, [AGENTS.b.id])).status === 200, 'the Owner narrows the Admin to bravo');
  check((await useOn(AGENTS.a.id)).notCovered, 'audit: alpha is refused now');
  check((await useOn(AGENTS.b.id)).works, 'bravo still works');
  check((await restoreAdminLists(ids.admin)).status === 200, 'the Admin has alpha and bravo again');

  section('4. The Admin is demoted');
  check((await api(`/users/${ids.admin}/role`, { method: 'PUT', as: OWNER, body: { role: 'User' } })).status === 200, 'the Owner demotes the Admin to User');
  try {
    for (const agent of [AGENTS.a, AGENTS.b, AGENTS.c]) {
      check((await useOn(agent.id)).notCovered, `audit: refused on ${agent.name}`);
    }
  } finally {
    check((await api(`/users/${ids.admin}/role`, { method: 'PUT', as: OWNER, body: { role: 'Admin' } })).status === 200, 'the Admin is an Admin again');
  }

  if (!arg('api-only')) {
    section('5. The editor note (browser)');
    const browser = await launch();
    try {
      for (const width of WIDTHS) {
        for (const [who, shown] of [
          [ADMIN_USER, true],
          [OWNER, false],
        ]) {
          const role = who === OWNER ? 'owner' : 'limited-admin';
          const { context, page, problems } = await watchedPage(browser, { width, height: width < 800 ? 844 : 900, expected: [{ status: 400, url: /\/agents\/[^/]+\/(env|channels|files|secrets)(\?|\/|$)/ }] });
          await loginAs(page, who, ADMIN);
          await page.goto(`${ADMIN}/users/${ids.user2}`, { waitUntil: 'networkidle' });
          await until(async () => (await page.locator('[data-assistant-account]').count()) > 0, { timeout: 15000 });
          await sleep(500);
          const rowNote = page.locator('[data-grant-ceiling-note]');
          check((await rowNote.count()) === (shown ? 1 : 0), `${width}px ${role}: the note under the assistant row is ${shown ? 'shown' : 'not shown'}`);
          if (shown && (await rowNote.count()) === 1) {
            check(((await rowNote.textContent()) ?? '').replace(/\s+/g, ' ').trim() === NOTE, `${width}px: the copy is the contract's`);
            await rowNote.scrollIntoViewIfNeeded();
          }
          await shot(page, `audit-grants-row-${role}-${width}`);
          const opener = page.locator('[data-assistant-account-advanced]').first();
          if ((await opener.count()) > 0) {
            await opener.click();
            await until(async () => (await page.locator('[data-assistant-advanced]').count()) > 0, { timeout: 8000 });
            await sleep(400);
            const sheetNote = page.locator('[data-assistant-advanced] [data-grant-ceiling-note]');
            check((await sheetNote.count()) === (shown ? 1 : 0), `${width}px ${role}: the note in the custom-pick sheet is ${shown ? 'shown' : 'not shown'}`);
            await shot(page, `audit-grants-sheet-${role}-${width}`);
          } else {
            check(false, `${width}px ${role}: the custom-pick sheet opener is on the page`);
          }
          check(problems.length === 0, `${width}px ${role}: no console error or failed request${problems.length ? `: ${problems.join('; ')}` : ''}`);
          await context.close();
        }
      }
    } finally {
      await browser.close();
    }
  }
} finally {
  await restoreAdminLists(ids.admin);
  const failed = await putBack();
  check(failed.length === 0, `the assistant settings are put back${failed.length ? `: ${failed.join(', ')}` : ''}`);
}

done('audit-grants');
