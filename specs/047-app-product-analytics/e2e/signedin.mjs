// Spec 047 e2e, the signed-in half (Story 2, quickstart run 3): an owner
// allows analytics, signs in, pins, shares, creates an agent, starts a new
// chat, opens the profile switch and signs out. Every event is read back from
// the local collector (collector.mjs) and checked for what it must and must
// never carry.
//
// Runs against the local stack of the 041 e2e (API of this branch on a
// scratch "e2e" database, seeded with specs/041-agent-turn-indicators/e2e/
// seed.mjs, scriptedRuntime.mjs running) and an app started with
// NUXT_PUBLIC_ANALYTICS_HOST pointing at the collector. Environment as in
// that spec, plus EVENTS (the collector's file) and E2E_OUT (screenshots,
// never the repository). Store actions are called through the page's own
// Pinia, the same functions the buttons call; pin and new chat are clicked.
import { createRequire } from 'node:module';
import { mkdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { APP, control, prisma, sleep } from '../../035-tool-reconnect-chat-queue/evidence/lib.mjs';
import { ACCOUNTS, AGENTS, PASSWORD } from '../../035-tool-reconnect-chat-queue/evidence/seed.mjs';

const { chromium } = createRequire(path.join(process.env.PLAYWRIGHT_CORE ?? process.cwd(), 'package.json'))(
  'playwright-core',
);
const EVENTS = process.env.EVENTS ?? 'events.jsonl';
const OUT = process.env.E2E_OUT ?? path.join(tmpdir(), 'ranch-047-e2e');
const CHROME = process.env.CHROME ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe';
mkdirSync(OUT, { recursive: true });

const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
}
const events = () =>
  readFileSync(EVENTS, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((l) => JSON.parse(l).event)
    .filter(Boolean);
const since = (n) => events().slice(n);
const named = (list, name) => list.filter((e) => e.event === name);

/** Calls an action of a Pinia store of the page; returns its result as plain data. */
function storeAction(page, store, action, args) {
  return page.evaluate(
    async ({ store, action, args }) => {
      const pinia = document.querySelector('#__nuxt').__vue_app__.config.globalProperties.$pinia;
      const s = pinia._s.get(store);
      const out = await s[action](...args);
      return out ? JSON.parse(JSON.stringify(out)) : null;
    },
    { store, action, args },
  );
}

// The SDK drops events from a browser that says it is automated.
const browser = await chromium.launch({
  executablePath: CHROME,
  args: ['--disable-blink-features=AutomationControlled'],
});
const context = await browser.newContext({
  viewport: { width: 1440, height: 900 },
  locale: 'en-US',
  userAgent:
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36',
});
const page = await context.newPage();
const owner = ACCOUNTS.owner;
const ownerRow = await prisma().user.findUnique({ where: { email: owner.email } });

// 1. Allow, then sign in.
await page.goto(`${APP}/login`, { waitUntil: 'networkidle' });
await sleep(1500);
await page.locator('[data-testid="analytics-consent-allow"]').click();
let mark = events().length;
await page.fill('#auth-email', owner.email);
await page.fill('#auth-password', PASSWORD);
await page.click('button[type=submit]');
await page.waitForURL((u) => !u.pathname.includes('login'), { timeout: 30_000 });
await sleep(4000);
let ev = since(mark);
check('login_completed', named(ev, 'login_completed').length === 1);
const identify = named(ev, '$identify')[0];
check('identified by the account id', identify?.properties?.distinct_id === ownerRow.id, String(identify?.properties?.distinct_id));
check('person property is the role only', JSON.stringify(identify?.$set ?? {}).includes('"role":"Owner"') && !JSON.stringify(identify ?? {}).includes(owner.email) && !JSON.stringify(identify ?? {}).includes(owner.name));

// 2. Pin and unpin through the store action the rail's button calls.
await page.goto(`${APP}/agents/${AGENTS.A.id}`, { waitUntil: 'networkidle' });
await sleep(2500);
mark = events().length;
await storeAction(page, 'agent', 'setPinned', [AGENTS.B.id, true]);
await sleep(3500);
check('agent_pinned on pin', named(since(mark), 'agent_pinned').length === 1);
mark = events().length;
await storeAction(page, 'agent', 'setPinned', [AGENTS.B.id, false]);
await sleep(3500);
check('nothing on unpin', named(since(mark), 'agent_pinned').length === 0);

// 3. Share.
mark = events().length;
const link = await storeAction(page, 'share', 'share', [AGENTS.A.id]);
await sleep(3500);
ev = since(mark);
check('agent_shared', named(ev, 'agent_shared').length === 1 && !!link);
check('no share token in any event', !!link?.token && !JSON.stringify(events()).includes(link.token));

// 4. Create an agent from a template.
const template = await prisma().template.upsert({
  where: { name: 'Analytics Probe Template' },
  update: {},
  create: { name: 'Analytics Probe Template', description: 'e2e', image: 'example.com/probe:1' },
});
mark = events().length;
let created = null;
try {
  created = await storeAction(page, 'agent', 'create', [{ name: 'Analytics Probe', templateId: template.id }]);
} catch (err) {
  console.log(`create threw: ${String(err).slice(0, 160)}`);
}
await sleep(3500);
ev = since(mark);
check('agent_created when the API created one', created ? named(ev, 'agent_created').length === 1 : named(ev, 'agent_created').length === 0, created ? 'created' : 'API refused, so no event');
check('no agent name in any event', !JSON.stringify(events()).includes('Analytics Probe'));

// 5. A message, then New chat.
await page.goto(`${APP}/agents/${AGENTS.A.id}`, { waitUntil: 'networkidle' });
await sleep(2500);
const box = page.locator('textarea').last();
await box.fill('analytics probe #plain');
await box.press('Enter');
await sleep(1500);
try {
  await control('/finish', { agent: 'A' });
} catch {
  // No scripted turn pending: the reply is already there.
}
await sleep(2500);
mark = events().length;
await page.getByRole('button', { name: /new chat/i }).first().click();
await page.locator('[role=dialog] button').last().click();
await sleep(4000);
ev = since(mark);
check('chat_started', named(ev, 'chat_started').length === 1);
check('no message text in any event', !JSON.stringify(events()).includes('analytics probe'));

// 6. Profile: the switch, on; withdraw, then allow again.
await page.goto(`${APP}/profile?tab=account`, { waitUntil: 'networkidle' });
await sleep(2500);
const sw = page.locator('[data-testid="analytics-consent-switch"]');
check('profile switch shown, on', (await sw.getAttribute('aria-checked')) === 'true');
await sw.scrollIntoViewIfNeeded();
await page.screenshot({ path: path.join(OUT, 'profile-switch-1440.png') });
await page.setViewportSize({ width: 390, height: 844 });
await sw.scrollIntoViewIfNeeded();
await page.screenshot({ path: path.join(OUT, 'profile-switch-390.png') });
await page.setViewportSize({ width: 1440, height: 900 });
await sw.click();
await sleep(800);
const keysOff = await page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('ph_')));
const stored = await page.evaluate(() => localStorage.getItem('ranch.analytics.consent'));
check('withdraw from profile: declined stored', /declined/.test(stored ?? ''), stored ?? '');
mark = events().length;
await page.goto(`${APP}/agents`, { waitUntil: 'networkidle' });
await sleep(4000);
const offViews = named(since(mark), '$pageview');
check(
  'after withdrawal, views are cookieless',
  offViews.length > 0 && offViews.every((e) => e.properties?.$cookieless_mode === true),
  `${offViews.length} views; ph keys left: ${keysOff.join(',')}`,
);
await page.goto(`${APP}/profile?tab=account`, { waitUntil: 'networkidle' });
await sleep(2000);
await page.locator('[data-testid="analytics-consent-switch"]').click();
await sleep(1500);
check('allow again from profile', (await page.locator('[data-testid="analytics-consent-switch"]').getAttribute('aria-checked')) === 'true');

// 7. Sign out: the browser is no longer the account.
mark = events().length;
await page.goto(`${APP}/agents`, { waitUntil: 'networkidle' });
await sleep(1500);
await page.evaluate(async () => {
  const pinia = document.querySelector('#__nuxt').__vue_app__.config.globalProperties.$pinia;
  await pinia._s.get('auth').logout();
});
await page.goto(`${APP}/install`, { waitUntil: 'networkidle' });
await sleep(4000);
const after = named(since(mark), '$pageview').at(-1);
check('after sign-out, not the account', !!after && after.properties?.distinct_id !== ownerRow.id, String(after?.properties?.distinct_id));

// 8. Over everything this run sent.
const all = JSON.stringify(events());
check('no email or at sign anywhere', !all.includes('@'));
check('no agent id in any path', !all.includes(AGENTS.A.id) && !all.includes(AGENTS.B.id));
const names = [...new Set(events().map((e) => e.event))];
check(
  'only allowed event names',
  names.every((n) => /^(\$pageview|\$identify|\$set|\$opt_in|signup_|login_|chat_|agent_)/.test(n)),
  names.join(','),
);

await browser.close();
await prisma().$disconnect();
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} passed; screenshots in ${OUT}`);
process.exit(failed.length ? 1 : 0);
