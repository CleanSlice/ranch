// The way into the console does not jump (RANCH-117, User Story 8; quickstart
// part 1).
//
//   node specs/052-first-impression/e2e/console-way.mjs
//   node specs/052-first-impression/e2e/console-way.mjs --only en-1440
//   node specs/052-first-impression/e2e/console-way.mjs --first     the first three ways only
//
// Every page carries a recorder: on each animation frame it writes down which
// page is painted, where the header's logo and links stand, and whether the
// footer is there. A page that was on screen for one frame is in that record.
// Chrome runs with visible scrollbars, otherwise the 10 px they take cannot
// be seen.
//
// On v0.3.209 the first three ways FAIL, with a page in between and the logo
// at 16, 96 and 16 px at 1440 px. If they pass there, the recorder is broken.
//
// Four runs side by side: English at 390 and 1440 px, Russian at 1440 px, and
// the positions of the header at four widths.
//
// Needs a build of the app (APP_URL), the API (API_URL) after
// specs/032-agent-user-access/e2e/seed.mjs, its fakeRuntime.mjs, and
// PLAYWRIGHT_DIR. Holds and changes the API's answers in the browser only.
import {
  AGENTS,
  API,
  APP,
  CHROME,
  OWNER,
  USER,
  api,
  arg,
  chatOn,
  check,
  chromium,
  done,
  loginAs,
  shot,
  sleep,
  until,
  watchedPage,
} from '../../032-agent-user-access/e2e/lib.mjs';

const REMEMBERED = AGENTS.a.id;
const LOGO_LEFT = 16;
const only = arg('only');
const firstOnly = Boolean(arg('first'));

// ------------------------------------------------------------- the recorder

function recorder() {
  const frames = [];
  window.__way = {
    frames,
    /** A store of the page: the one door the page itself leaves open. */
    store: (id) => document.querySelector('#__nuxt').__vue_app__.config.globalProperties.$pinia._s.get(id),
  };
  const shown = (selector) => document.querySelector(selector) !== null;
  const painted = (header) => {
    if (shown('.landing')) return 'landing';
    if (shown('.agent-workspace')) return 'agent';
    if (shown('[data-profile]')) return 'profile';
    if (shown('[data-agents-failed]')) return 'failed';
    if (/\/agents$/.test(location.pathname) && (shown('[data-agents-empty]') || shown('main [data-new-agent]'))) return 'empty';
    if (/\/agents\/create$/.test(location.pathname)) return 'create';
    if (/\/templates$/.test(location.pathname)) return 'templates';
    if (/\/chats\//.test(location.pathname)) return 'chat';
    // The console's header with nothing the person came for under it.
    return header ? 'between' : 'blank';
  };
  const tick = () => {
    const header = shown('.landing') ? null : document.querySelector('header');
    frames.push({
      page: painted(header),
      path: location.pathname,
      footer: !shown('.landing') && shown('footer'),
      at: header
        ? [
            'a',
            '[data-motion-switch]',
            'select',
            '[data-profile-pill]',
            '[data-profile-pill] ~ button',
          ].map((s) => Math.round(header.querySelector(s)?.getBoundingClientRect().left ?? -1))
        : null,
    });
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

const distinct = (list) => [...new Set(list)];
const runs = (list) => list.filter((x, i) => x !== list[i - 1]);

// ---------------------------------------------------------------- one person

async function open(browser, name, { width, lang = 'en', expected = [] }) {
  const height = width < 600 ? 844 : 900;
  const { context, page, problems } = await watchedPage(browser, { width, height, expected });
  if (lang !== 'en') await context.addCookies([{ name: 'i18n_redirected', value: lang, url: APP }]);
  await context.addInitScript(recorder);
  const prefix = lang === 'en' ? '' : `/${lang}`;
  const ok = (value, message) => check(value, `[${name}] ${message}`);
  const url = (path) => `${APP}${prefix}${path}`;
  const at = () => new URL(page.url()).pathname;
  const agentPath = (id) => `${prefix}/agents/${id}`;

  /** Does `act`, waits for what it leads to, returns every frame of the way. */
  async function walk(act, settled = '.agent-workspace') {
    await page.evaluate(() => void (window.__way.frames.length = 0));
    await act();
    await page.locator(settled).first().waitFor({ state: 'visible', timeout: 20000 });
    await sleep(900);
    return page.evaluate(() => window.__way.frames);
  }

  /**
   * The pages painted, and a header that stood still on all of them. On a full
   * load (`cold`) the links are not compared: their words change width when
   * the web font arrives.
   */
  function judge(way, frames, pages, { cold = false } = {}) {
    const seen = runs(frames.map((f) => f.page)).filter((p) => p !== 'blank');
    ok(seen.join(' > ') === pages.join(' > '), `${way}: ${pages.join(' > ')}${seen.join() === pages.join() ? '' : `, painted ${seen.join(' > ')}`}`);
    const headed = frames.filter((f) => f.at);
    const logos = runs(headed.map((f) => f.at[0]));
    ok(logos.length === 1 && logos[0] === LOGO_LEFT, `${way}: the logo stands at ${LOGO_LEFT} px${logos.length === 1 ? '' : `, was at ${logos.join(', ')}`}`);
    const links = distinct(headed.map((f) => f.at.slice(1).join(' ')));
    if (!cold) ok(links.length === 1, `${way}: the links stand still${links.length === 1 ? '' : `, were at ${links.join(' | ')}`}`);
    const strays = frames.filter((f) => f.footer && ['agent', 'between'].includes(f.page)).length;
    ok(strays === 0, `${way}: no footer flashes${strays ? ` (${strays} frames)` : ''}`);
  }

  const logo = () => page.locator('header a').first().click();
  const footerAgents = () => page.locator(`footer a[href="${prefix}/agents"]`).first().click();
  async function goto(path, settled) {
    await page.goto(url(path), { waitUntil: 'load' });
    await page.locator(settled).first().waitFor({ state: 'visible', timeout: 20000 });
    await page.waitForLoadState('networkidle').catch(() => undefined);
  }
  const toLanding = () => goto('/', '.land-hero__cta a[href$="/agents"]');
  const openConsole = () => page.locator('.land-hero__cta a[href$="/agents"]').first().click();

  /** The answer to GET /agents, changed until the returned function is called. */
  async function list(answer) {
    const match = (u) => u.href.startsWith(API) && u.pathname === '/agents';
    await page.route(match, answer);
    return () => page.unroute(match);
  }
  const json = (status, body) => (route) =>
    route.fulfill({
      status,
      contentType: 'application/json',
      headers: { 'access-control-allow-origin': APP, 'access-control-allow-credentials': 'true' },
      body: JSON.stringify(body),
    });

  await loginAs(page, OWNER);
  return {
    context, page, problems, ok, url, at, agentPath, prefix,
    walk, judge, logo, footerAgents, goto, toLanding, openConsole, list, json,
  };
}

// ------------------------------------------------------------------ the ways

async function ways(browser, name, options) {
  const me = await open(browser, name, {
    ...options,
    expected: [
      { status: 500, url: /\/agents(\?|$)/ },
      { status: 401, url: '/agent-links' },
      { status: 401, url: '/auth/refresh' },
    ],
  });
  const { page, ok, at, agentPath, prefix, walk, judge } = me;
  const width = options.width;

  await me.goto(`/agents/${REMEMBERED}`, '.agent-workspace textarea');
  {
    const before = await page.evaluate(() => history.length);
    judge('agent, logo', await walk(me.logo), ['agent']);
    ok(at() === agentPath(REMEMBERED), `agent, logo: the same agent is open (${at()})`);
    ok((await page.evaluate(() => history.length)) === before, 'agent, logo: nothing is added to the history');
  }

  for (const [by, act] of [['logo', me.logo], ['Agents', me.footerAgents]]) {
    await me.goto('/profile', '[data-profile]');
    judge(`profile, ${by}`, await walk(act), ['profile', 'agent']);
    await page.goBack();
    ok(Boolean(await until(() => at() === `${prefix}/profile`, { timeout: 5000 })), `profile, ${by}: one Back returns to the profile (${at()})`);
  }

  await me.toLanding();
  judge('landing, Open console', await walk(me.openConsole), ['landing', 'agent']);
  await me.toLanding();
  judge(
    'landing, Agents',
    await walk(async () => {
      if (width >= 1024) return page.locator('.land-header__link[href$="/agents"]').first().click();
      await page.locator('.land-header__burger').click();
      await page.locator('.land-header__menu-link[href$="/agents"]').click();
    }),
    ['landing', 'agent'],
  );
  if (firstOnly) return finish(me);

  {
    await me.toLanding();
    const free = await me.list(async (route) => {
      await sleep(3000);
      // The agent's page asks once more; that answer may outlive this way.
      await route.continue().catch(() => undefined);
    });
    const started = Date.now();
    const frames = await walk(me.openConsole);
    judge('landing, the list held for 3 s', frames, ['landing', 'agent']);
    ok(Date.now() - started > 3000, 'the list held for 3 s: it was held');
    await free();
  }

  {
    // Gone elsewhere while the list is on its way: its answer does not pull
    // the person back.
    await me.toLanding();
    const free = await me.list(async (route) => {
      await sleep(2000);
      await route.continue().catch(() => undefined);
    });
    await me.openConsole();
    await sleep(300);
    await page.evaluate((path) => document.querySelector(`.landing a[href="${path}"]`).click(), `${prefix}/install`);
    await sleep(3000);
    ok(at() === `${prefix}/install`, `gone elsewhere while the list is on its way: the person stays there (${at()})`);
    await free();
  }

  {
    // One agent in the store, as a notice about its answer leaves it.
    await me.toLanding();
    const other = AGENTS.b.id;
    const held = await page.evaluate(async (id) => {
      const store = window.__way.store('agent');
      await store.fetchById(id);
      return store.agents.map((a) => a.id).join();
    }, other);
    judge('landing, one agent in the store', await walk(me.openConsole), ['landing', 'agent']);
    ok(held === other && at() === agentPath(REMEMBERED), `one agent in the store: the remembered agent opens, not that one (${at()})`);
  }

  for (const path of prefix ? ['/agents'] : ['/agents', '/ru/agents']) {
    await page.goto(prefix ? me.url(path) : `${APP}${path}`, { waitUntil: 'load' });
    await page.locator('.agent-workspace').waitFor({ state: 'visible', timeout: 20000 });
    await sleep(500);
    const frames = await page.evaluate(() => window.__way.frames);
    judge(`${prefix}${path} opened directly`, frames, ['agent'], { cold: true });
    ok(at() === `${prefix}${path}/${REMEMBERED}`, `${prefix}${path} opened directly: the language is kept (${at()})`);
  }
  // The Russian address above was remembered as this browser's language.
  await me.context.addCookies([{ name: 'i18n_redirected', value: options.lang ?? 'en', url: APP }]);

  {
    const gone = 'agent-00000052-0000-4000-8000-00000000dead';
    const { id } = (await api('/auth/me', { as: OWNER })).body;
    const listed = (await api('/agents', { as: OWNER })).body;
    const first = (listed.find((a) => a.status === 'running') ?? listed[0]).id;
    await me.toLanding();
    await page.evaluate(([key, value]) => localStorage.setItem(key, value), [`agent:lastOpened:${id}`, gone]);
    const asked = [];
    const note = (request) => request.url().includes(gone) && asked.push(request.url());
    page.on('request', note);
    judge('the remembered agent is gone', await walk(me.openConsole), ['landing', 'agent']);
    page.off('request', note);
    ok(at() === agentPath(first) && asked.length === 0, `the remembered agent is gone: the first running one opens, the old one is not asked for (${at()}, ${asked.length} requests)`);
    await me.goto(`/agents/${REMEMBERED}`, '.agent-workspace textarea');
  }

  {
    const empty = 'main [data-new-agent]';
    const free = await me.list(me.json(200, { success: true, data: [] }));
    await me.goto('/profile', '[data-profile]');
    judge('no agents', await walk(me.logo, empty), ['profile', 'empty']);
    await shot(page, `way-${name}-empty`);
    // What creating an agent leaves in the history: the empty page, the form,
    // the agent.
    await page.locator(empty).first().click();
    await page.waitForURL((u) => u.pathname === `${prefix}/agents/create`);
    await free();
    await page.locator(`main a[href="${prefix}/agents"]`).first().click();
    await page.locator('.agent-workspace').waitFor({ state: 'visible', timeout: 20000 });
    const trail = [];
    for (let i = 0; i < 3 && at() !== `${prefix}/profile`; i++) {
      await page.goBack();
      await sleep(900);
      trail.push(at());
    }
    ok(at() === `${prefix}/profile`, `no agents, then one: Back is not a trap (${trail.join(' < ')})`);
  }

  {
    // An administrator gives the first agent while the person looks around.
    const free = await me.list(me.json(200, { success: true, data: [] }));
    await me.goto('/profile', '[data-profile]');
    await walk(me.logo, 'main [data-new-agent]');
    await free();
    await page.locator(`footer a[href="${prefix}/templates"]`).click();
    await page.waitForURL((u) => u.pathname === `${prefix}/templates`);
    await sleep(500);
    judge('no agents, then one was given: templates, logo', await walk(me.logo), ['templates', 'agent']);
  }

  {
    const free = await me.list(me.json(500, { statusCode: 500, message: 'made up' }));
    await me.toLanding();
    judge('the list answers 500', await walk(me.openConsole, '[data-agents-failed]'), ['landing', 'failed']);
    await shot(page, `way-${name}-failed`);
    await free();
    judge('Try again', await walk(() => page.locator('[data-agents-failed] button').click()), ['failed', 'agent']);
  }

  {
    const free = await me.list(me.json(200, { success: true, data: [] }));
    await me.toLanding();
    await walk(me.openConsole, 'main [data-new-agent]');
    await free();
    const frames = await walk(() => page.evaluate(() => void (window.__way.store('maintenance').recoveredAt = Date.now())));
    judge('an agent appears while the API is updated', frames, ['empty', 'agent']);
  }

  {
    await me.goto(`/agents/${REMEMBERED}`, '.agent-workspace textarea');
    await page.locator('[data-panel-view="history"]').click();
    await page.waitForURL((u) => u.search !== '');
    judge('agent with its history open, logo', await walk(me.logo), ['agent']);
    const pressed = await page.locator('[data-panel-view="chat"]').getAttribute('aria-pressed');
    ok(at() === agentPath(REMEMBERED) && pressed === 'true', 'agent with its history open, logo: the chat stands in its place');
  }

  await anotherPerson(me, name);
  return finish(me);
}

/** The session ends by itself, and somebody else signs in in the dialog. */
async function anotherPerson(me, name) {
  const { context, page, ok, at, agentPath } = me;
  const theirs = (await api('/agents', { as: USER })).body;
  const landing = (theirs.find((a) => a.status === 'running') ?? theirs[0]).id;
  const dialog = page.locator('[role="dialog"][aria-labelledby="auth-session-ended-title"]');
  const kept = (await context.cookies()).filter((c) => c.name === 'i18n_redirected');
  await context.clearCookies();
  await context.addCookies(kept);
  // The links between agents are read every 30 s; here they are read at once.
  const match = (u) => u.href.startsWith(API) && u.pathname === '/agent-links';
  await page.route(match, me.json(401, { statusCode: 401, code: 'TOKEN_EXPIRED', message: 'Token expired' }));
  await page.evaluate(() => void window.__way.store('agent').fetchLinks());
  await dialog.waitFor({ state: 'visible', timeout: 10000 });
  await page.unroute(match);
  await dialog.locator('input[type="email"]').fill(USER.email);
  await dialog.locator('input[type="password"]').fill(USER.password);
  await Promise.all([
    page.waitForEvent('load', { timeout: 20000 }).catch(() => undefined),
    dialog.locator('button[type="submit"]').click(),
  ]);
  const chat = chatOn(page, '.agent-workspace');
  await chat.ready();
  ok(at() === agentPath(landing), `another person signs in in the dialog: their agent opens (${at()})`);
  ok(Boolean(await chat.say(`hello from ${name}`)), 'another person signs in in the dialog: the chat answers');
  const frames = await page.evaluate(() => window.__way.frames);
  me.judge('another person signs in in the dialog', frames, ['agent'], { cold: true });
}

// ------------------------------------------------- the header at four widths

async function positions(browser, name) {
  const me = await open(browser, name, { width: 1440, expected: [{ status: 404, url: '/chats/' }] });
  const { page, ok } = me;
  const read = async () => (await page.evaluate(() => window.__way.frames.at(-1))).at.join(' ');
  for (const width of [390, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 700 });
    const at = {};
    await me.goto('/profile', '[data-profile]');
    at.profile = await read();
    await me.goto('/agents/create', 'main h1, main form');
    at['New agent'] = await read();
    await me.goto('/chats/00000052-0000-4000-8000-00000000dead', 'main [role="status"]');
    at.chat = await read();
    await me.goto(`/agents/${REMEMBERED}`, '.agent-workspace textarea');
    at.agent = await read();
    await page.locator('[data-sheet-delete]').first().click();
    await page.locator('[role="alertdialog"]').waitFor({ state: 'visible', timeout: 5000 });
    await sleep(400);
    at['delete dialog'] = await read();
    await page.keyboard.press('Escape');
    const spots = distinct(Object.values(at));
    ok(spots.length === 1, `${width} px: one place for the logo and the links on ${Object.keys(at).join(', ')}${spots.length === 1 ? ` (${spots[0]})` : `: ${JSON.stringify(at)}`}`);
  }
  return finish(me);
}

async function finish({ context, problems, ok }) {
  ok(problems.length === 0, `no console error, no unexpected failed request${problems.length ? `: ${distinct(problems).join(' | ')}` : ''}`);
  await context.close();
}

// ---------------------------------------------------------------------- run

const browser = await chromium.launch({
  executablePath: CHROME,
  headless: true,
  ignoreDefaultArgs: ['--hide-scrollbars'],
});
const jobs = {
  'en-390': () => ways(browser, 'en-390', { width: 390 }),
  'en-1440': () => ways(browser, 'en-1440', { width: 1440 }),
  'ru-1440': () => ways(browser, 'ru-1440', { width: 1440, lang: 'ru' }),
  positions: () => positions(browser, 'positions'),
};
try {
  const chosen = Object.entries(jobs).filter(([name]) => (only ? name === only : !firstOnly || name !== 'positions'));
  const ended = await Promise.allSettled(chosen.map(([, run]) => run()));
  ended.forEach((e, i) => e.status === 'rejected' && check(false, `[${chosen[i][0]}] stopped: ${String(e.reason?.stack ?? e.reason).slice(0, 600)}`));
} finally {
  await browser.close();
}

done('console-way');
