// Spec 047 e2e: the app console's analytics, checked against a local
// collector (collector.mjs). Two runs, one per app start:
//
//   off  the app started without NUXT_PUBLIC_ANALYTICS_*: nothing is sent,
//        nothing is loaded, no banner, no footer link (Story 3, SC-003)
//   on   the app started with NUXT_PUBLIC_ANALYTICS_HOST pointing at the
//        collector: cookieless page views with clean paths, locale and utm
//        tags; the funnel's first step; consent decline / reopen / allow
//        (Stories 1 and 4); nothing that identifies anyone (SC-004)
//
// The signed-in half (Story 2) needs the API and a database and is not run
// here; quickstart.md run 3 covers it.
//
//   PLAYWRIGHT_CORE  a directory with playwright-core installed
//   CHROME           a Chromium binary (default: the installed Chrome)
//   APP              the app's address (default http://localhost:3471)
//   EVENTS           the collector's JSON-lines file
//   E2E_OUT          where screenshots go (never the repository)
//
//   node analytics.mjs off|on
import { createRequire } from 'node:module';
import { mkdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const { chromium } = createRequire(path.join(process.env.PLAYWRIGHT_CORE ?? process.cwd(), 'package.json'))(
  'playwright-core',
);

const MODE = process.argv[2];
const APP = process.env.APP ?? 'http://localhost:3471';
const EVENTS = process.env.EVENTS ?? 'events.jsonl';
const OUT = process.env.E2E_OUT ?? path.join(tmpdir(), 'ranch-047-e2e');
const CHROME = process.env.CHROME ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const TOKEN = 'abc123def456ghi789jkl012';
mkdirSync(OUT, { recursive: true });

const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function events() {
  return readFileSync(EVENTS, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line));
}

async function open(context, url, settle = 3500) {
  const page = await context.newPage();
  await page.goto(`${APP}${url}`, { waitUntil: 'networkidle' });
  await sleep(settle);
  return page;
}

async function shot(page, name) {
  await page.screenshot({ path: path.join(OUT, `${name}.png`) });
}

// The SDK drops events from a browser that says it is automated
// (`navigator.webdriver`); this flag keeps Chrome from saying so.
const browser = await chromium.launch({
  executablePath: CHROME,
  args: ['--disable-blink-features=AutomationControlled'],
});

// The SDK drops events from a user agent that looks like a bot, and headless
// Chrome's does; a real browser's is what this run imitates.
const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36';

async function newContext(extra = {}) {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    userAgent: USER_AGENT,
    ...extra,
  });
  const requests = [];
  const errors = [];
  context.on('request', (r) => requests.push(r.url()));
  context.on('page', (p) =>
    p.on('console', (m) => {
      // Only errors of this feature count. Without an API the console logs
      // refused requests, and the landing's beams log a hydration mismatch
      // on main as well; neither is analytics.
      if (m.type() === 'error' && /posthog|analytics/i.test(m.text())) errors.push(m.text());
    }),
  );
  return { context, requests, errors };
}

if (MODE === 'off') {
  const { context, requests } = await newContext();
  for (const url of ['/', '/install', '/register', '/login']) {
    const page = await open(context, url, 2000);
    check(`off: no banner on ${url}`, (await page.locator('[data-testid="analytics-consent"]').count()) === 0);
    check(
      `off: no footer link on ${url}`,
      (await page.locator('[data-testid="analytics-consent-settings"]').count()) === 0,
    );
    await page.close();
  }
  const analyticsHits = requests.filter((u) => /127\.0\.0\.1:8010|localhost:8010|posthog/i.test(u));
  check('off: no request to the collector and no SDK chunk', analyticsHits.length === 0, analyticsHits.slice(0, 3).join(' '));
  check('off: the collector got nothing', events().length === 0, `${events().length} lines`);
} else if (MODE === 'on') {
  // 1. A visitor who does not answer: counted, nothing stored.
  const a = await newContext({ colorScheme: 'dark' });
  let page = await open(a.context, '/?utm_source=test&utm_campaign=q4');
  check('on: banner shown to a new visitor', await page.locator('[data-testid="analytics-consent"]').isVisible());
  await shot(page, 'banner-1440-dark-en');
  await page.close();
  for (const url of ['/install', '/ru/install', `/share?token=${TOKEN}`, '/register']) {
    page = await open(a.context, url);
    if (url === '/ru/install') await shot(page, 'banner-1440-dark-ru');
    if (url === '/register') await shot(page, 'banner-1440-dark-register');
    await page.close();
  }
  page = await a.context.newPage();
  await page.goto(`${APP}/install`, { waitUntil: 'networkidle' });
  const storage = await page.evaluate(() => Object.keys(localStorage));
  const cookies = (await a.context.cookies()).map((c) => c.name);
  check(
    'on: nothing of the SDK stored before an answer',
    !storage.some((k) => /^ph_/.test(k) && !/opt_in_out/.test(k)) && !cookies.some((c) => /^ph_/.test(c)),
    `localStorage=${storage.join(',')} cookies=${cookies.join(',')}`,
  );
  await page.close();
  await sleep(4000);

  let ev = events().filter((l) => l.event);
  const views = ev.filter((l) => l.event.event === '$pageview').map((l) => l.event.properties ?? {});
  const paths = views.map((p) => `${p.$pathname}|${p.locale}`);
  check('on: page views arrive', views.length >= 5, paths.join(' '));
  check('on: / with utm tags', views.some((p) => p.$pathname === '/' && p.utm_source === 'test' && p.utm_campaign === 'q4'));
  check('on: /ru/install counted as /install, locale ru', views.some((p) => p.$pathname === '/install' && p.locale === 'ru'));
  check('on: share page has no token', views.some((p) => p.$pathname === '/share') && !JSON.stringify(ev).includes(TOKEN));
  check('on: signup_viewed', ev.some((l) => l.event.event === 'signup_viewed'));
  check('on: no at sign anywhere', !JSON.stringify(ev).includes('@'));
  check(
    'on: only allowed event names',
    ev.every((l) => /^(\$pageview|\$identify|\$set|\$opt_in|signup_|login_|chat_|agent_)/.test(l.event.event)),
    [...new Set(ev.map((l) => l.event.event))].join(','),
  );
  check(
    'on: cookieless before an answer',
    views.every((p) => p.$cookieless_mode === true && String(p.distinct_id).startsWith('$posthog_cookieless')),
    [...new Set(views.map((p) => `${p.$cookieless_mode}:${String(p.distinct_id).slice(0, 20)}`))].join(','),
  );
  check(
    'on: no id in any path property',
    !/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i.test(
      JSON.stringify(ev.map((l) => Object.entries(l.event.properties ?? {}).filter(([k]) => /path|url|referrer/i.test(k)))),
    ),
  );
  check('on: no console errors', a.errors.length === 0, a.errors.slice(0, 2).join(' | '));
  await a.context.close();

  // 2. Phone width, light, both languages.
  const m = await newContext({ viewport: { width: 390, height: 844 }, colorScheme: 'light' });
  page = await open(m.context, '/', 1500);
  check('on: banner fits 390 px', (await page.locator('[data-testid="analytics-consent"]').boundingBox())?.width <= 358);
  await shot(page, 'banner-390-light-en');
  await page.close();
  page = await open(m.context, '/ru', 1500);
  await shot(page, 'banner-390-light-ru');

  // 3. Decline, reopen from the footer, allow.
  await page.locator('[data-testid="analytics-consent-decline"]').click();
  await sleep(500);
  check('on: decline hides the banner', (await page.locator('[data-testid="analytics-consent"]').count()) === 0);
  const declined = await page.evaluate(() => localStorage.getItem('ranch.analytics.consent'));
  check('on: decline is stored', /"declined"/.test(declined ?? ''), declined ?? 'none');
  await page.reload({ waitUntil: 'networkidle' });
  await sleep(1500);
  check('on: no banner after a reload', (await page.locator('[data-testid="analytics-consent"]').count()) === 0);
  const link = page.locator('[data-testid="analytics-consent-settings"]');
  await link.scrollIntoViewIfNeeded();
  await shot(page, 'footer-link-390-light-ru');
  await link.click();
  await sleep(500);
  check('on: footer link reopens the banner', await page.locator('[data-testid="analytics-consent"]').isVisible());
  await page.locator('[data-testid="analytics-consent-allow"]').click();
  await sleep(1500);
  const after = await page.evaluate(() => Object.keys(localStorage));
  check('on: allow stores the SDK id', after.some((k) => /^ph_/.test(k)), after.join(','));
  const before = events().length;
  await page.goto(`${APP}/install`, { waitUntil: 'networkidle' });
  await sleep(4000);
  const lateViews = events()
    .slice(before)
    .filter((l) => l.event?.event === '$pageview')
    .map((l) => l.event.properties ?? {});
  // Before an answer the id is the service's daily cookieless one; after
  // "Allow" it is the browser's own, kept between visits.
  check(
    'on: after allow, views carry a stored id',
    lateViews.length > 0 &&
      lateViews.every((p) => p.$cookieless_mode !== true && !String(p.distinct_id).startsWith('$posthog_cookieless')),
    JSON.stringify(lateViews.map((p) => p.distinct_id)).slice(0, 120),
  );
  check('on: no console errors (phone)', m.errors.length === 0, m.errors.slice(0, 2).join(' | '));
  await m.context.close();
} else {
  console.error('usage: node analytics.mjs off|on');
  process.exit(2);
}

await browser.close();
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} passed; screenshots in ${OUT}`);
process.exit(failed.length ? 1 : 0);
