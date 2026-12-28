// The landing's buttons, closing prompt and "Built on" (RANCH-117, User
// Stories 1, 4 and 7; quickstart part 2).
//
//   node specs/052-first-impression/e2e/landing.mjs
//   node specs/052-first-impression/e2e/landing.mjs --only closing
//
// Parts: look (both languages, signed out and in, four widths, `/` and
// `/install`), bar (the header at 1280 px), closing, stack, still (less
// motion), contrast, counted.
//
// Needs a production build of the app and nothing else: every answer of the
// API and of GitHub is given here, in the browser. Start it with
//
//   NUXT_PUBLIC_API_URL=http://localhost:3399          nothing listens there
//   NUXT_PUBLIC_ANALYTICS_HOST=http://localhost:8017   the collector below
//   NUXT_PUBLIC_ANALYTICS_KEY=phc_local
//   PORT=3000 node app/.output/server/index.mjs
//
//   APP_URL         default http://localhost:3000
//   PLAYWRIGHT_DIR  a directory with playwright-core (or playwright) installed
//   CHROME          default the installed Chrome
//   E2E_OUT         where screenshots go, never the repository
//
// The clipboard is a stand-in, so the machine's own is left alone.
import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const need = createRequire(path.join(process.env.PLAYWRIGHT_DIR ?? process.cwd(), 'package.json'));
const { chromium } = (() => {
  try {
    return need('playwright-core');
  } catch {
    return need('playwright');
  }
})();
const APP = process.env.APP_URL ?? 'http://localhost:3000';
const API = 'http://localhost:3399';
const CHROME = process.env.CHROME ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const OUT = process.env.E2E_OUT ?? path.join(tmpdir(), 'ranch-052-e2e');
const COLLECTOR_PORT = 8017;
const EVENTS = path.join(OUT, 'landing-events.jsonl');
const only = process.argv.includes('--only') ? process.argv[process.argv.indexOf('--only') + 1] : null;
mkdirSync(OUT, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const distinct = (list) => [...new Set(list)];
let passed = 0;
const failures = [];
function check(ok, name, detail = '') {
  if (ok) passed += 1;
  else failures.push(name);
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${!ok && detail ? `: ${detail}` : ''}`);
}

const SITES = [
  ['Kubernetes', 'https://kubernetes.io/'],
  ['Argo Workflows', 'https://argoproj.github.io/workflows/'],
  ['Docker', 'https://www.docker.com/'],
  ['Socket.IO', 'https://socket.io/'],
  ['Bridle', 'https://bridle.cleanslice.org/'],
];
// Fill, text and height of the two looks; `bar` is the header's size.
const LOOKS = {
  main: ['rgb(245, 161, 107)', 'rgb(18, 12, 24)', 48],
  'main bar': ['rgb(245, 161, 107)', 'rgb(18, 12, 24)', 52],
  second: ['rgb(37, 27, 43)', 'rgb(248, 245, 250)', 48],
};
const AGENT = {
  id: 'agent-demo',
  name: 'Docs Helper',
  status: 'running',
  isPublic: true,
  isFeatured: true,
  allowedOrigins: [new URL(APP).origin],
};
const PERSON = { id: 'user-1', name: 'Sample Person', email: 'person@example.com', role: 'User', status: 'active' };

// The SDK sends nothing from a browser that says it is automated.
const browser = await chromium.launch({
  executablePath: CHROME,
  args: ['--disable-blink-features=AutomationControlled'],
  ignoreDefaultArgs: ['--hide-scrollbars'],
});

/** A visitor's browser. `hold` keeps every late answer back for so long;
 *  `open` is the registration setting, null when the API fails to say. */
async function visitor({ width = 1440, height = 900, lang = 'en', signedIn = false, open = true, hold = 0, agent = false, refuse = false, touch = false, still = false, stars = 12345 } = {}) {
  const context = await browser.newContext({
    viewport: { width, height },
    locale: 'en-GB',
    colorScheme: 'dark',
    hasTouch: touch,
    isMobile: touch,
    reducedMotion: still ? 'reduce' : 'no-preference',
    userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36',
  });
  await context.addCookies([{ name: 'i18n_redirected', value: lang, url: APP }]);
  const cors = { 'access-control-allow-origin': new URL(APP).origin, 'access-control-allow-credentials': 'true', 'access-control-allow-headers': '*, authorization, content-type, x-ranch-console', 'access-control-allow-methods': '*, GET, POST' };
  const answer = async (route, status, data) => {
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    if (hold) await sleep(hold);
    return route
      .fulfill({ status, contentType: 'application/json', headers: cors, body: JSON.stringify({ success: status < 400, data }) })
      .catch(() => undefined);
  };
  await context.route(`${API}/**`, (route) => {
    const { pathname } = new URL(route.request().url());
    if (pathname === '/auth/refresh') return signedIn ? answer(route, 200, { accessToken: 'local', expiresIn: 900, user: PERSON }) : answer(route, 401, null);
    if (pathname === '/auth/me') return signedIn ? answer(route, 200, PERSON) : answer(route, 401, null);
    if (pathname === '/settings/auth') return open === null ? answer(route, 500, null) : answer(route, 200, [{ group: 'auth', name: 'registration_enabled', value: open }]);
    if (pathname === '/agents/public') return answer(route, 200, agent ? [AGENT] : []);
    return answer(route, 404, null);
  });
  await context.route('https://api.github.com/**', async (route) => {
    if (hold) await sleep(hold);
    await route
      .fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ stargazers_count: stars }) })
      .catch(() => undefined);
  });
  for (const [name, url] of SITES) {
    await context.route(`${url}**`, (route) => route.fulfill({ status: 200, contentType: 'text/html', body: `<title>${name}</title>` }));
  }
  await context.addInitScript(
    ({ signedIn, refuse }) => {
      if (location.protocol !== 'http:') return;
      if (signedIn) localStorage.setItem('ranch.session', '1');
      window.__copied = [];
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: {
          writeText: async (text) => {
            if (refuse) throw new DOMException('refused', 'NotAllowedError');
            window.__copied.push(text);
          },
        },
      });
    },
    { signedIn, refuse },
  );
  const page = await context.newPage();
  const problems = [];
  page.on('pageerror', (e) => problems.push(String(e).slice(0, 200)));
  page.on('console', (m) => {
    if (m.type() === 'error' && !/Failed to load resource|ERR_|WebSocket|socket/i.test(m.text())) problems.push(m.text().slice(0, 200));
  });
  const prefix = lang === 'en' ? '' : `/${lang}`;
  const goto = async (to) => {
    await page.goto(`${APP}${prefix}${to}` || APP, { waitUntil: 'load' });
    await page.evaluate(() => document.fonts.ready.then(() => undefined));
  };
  return { context, page, goto, problems };
}

const hydrated = (page) => page.waitForFunction(() => document.querySelector('#__nuxt')?.__vue_app__?.$nuxt?.isHydrating === false, null, { timeout: 15000 });

/** Scrolls an element in and waits until it stands still: sections arrive. */
async function bring(page, selector) {
  await page.locator(selector).first().evaluate(async (el) => {
    el.scrollIntoView({ block: 'center', behavior: 'instant' });
    await new Promise((r) => setTimeout(r, 300));
    const arriving = document.getAnimations().filter((a) => a.effect?.getComputedTiming().endTime !== Infinity && a.effect?.target?.contains?.(el));
    await Promise.all(arriving.map((a) => a.finished.catch(() => undefined)));
  });
  await sleep(200);
}

// -------------------------------------------------------------- look, widths

async function look({ lang, signedIn, width }) {
  const name = `[${lang} ${signedIn ? 'signed in' : 'guest'} ${width}]`;
  const ok = (value, what, detail) => check(value, `${name} ${what}`, detail);
  const { context, page, goto, problems } = await visitor({ width, lang, signedIn, hold: 2000, agent: true, height: width < 600 ? 844 : 900 });

  // Everything that arrives late is held back for 2 s, and where things stand
  // is written down on every frame. Offsets, because an entrance moves an
  // element by a transform and leaves its place alone.
  await page.addInitScript(() => {
    const place = (el) => {
      let x = 0;
      let y = 0;
      for (let at = el; at; at = at.offsetParent) {
        x += at.offsetLeft;
        y += at.offsetTop;
      }
      return `${x},${y},${el.offsetWidth},${el.offsetHeight}`;
    };
    window.__places = [];
    window.__words = [];
    const tick = () => {
      const cta = document.querySelector('.land-hero__cta');
      const demo = document.querySelector('#demo');
      if (document.fonts.status === 'loaded' && cta && demo) {
        const buttons = [...cta.children].map(place);
        const [x, y] = place(demo).split(',');
        window.__places.push([...buttons, `${x},${y}`].join(' | '));
        window.__words.push(cta.innerText.replace(/\s+/g, ' ').trim());
      }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  await goto('/');
  await page.evaluate(() => (window.__places.length = window.__words.length = 0));
  const wanted = signedIn ? '.land-hero__cta a[href$="/agents"]' : '.land-hero__cta a[href$="/register"]';
  await page.locator(wanted).waitFor({ timeout: 15000 });
  await page.waitForFunction(() => document.querySelectorAll('.land-hero__cta .land-gh-count').length === 1, null, { timeout: 15000 });
  await sleep(300);
  const places = distinct(await page.evaluate(() => window.__places));
  const words = distinct(await page.evaluate(() => window.__words));
  ok(words.length >= 2 && !/12[.,]3/.test(words[0]) && /12[.,]3/.test(words.at(-1)), 'the hero was watched from before the answers to after them', words.join('  ->  '));
  ok(places.length === 1, 'nothing in the hero moves when the session, the registration setting and the stars arrive', places.join('  ->  '));

  const read = () =>
    page.evaluate(() => {
      const seen = (el) => el.getClientRects().length > 0;
      const groups = {};
      for (const el of document.querySelectorAll('.land-btn')) {
        if (!seen(el)) continue;
        const css = getComputedStyle(el);
        const key = `${el.classList.contains('land-btn--main') ? 'main' : 'second'}${el.classList.contains('land-btn--bar') ? ' bar' : ''}`;
        const box = el.getBoundingClientRect();
        (groups[key] ??= new Set()).add([css.backgroundColor, css.color, Math.round(box.height)].join(' '));
        if (el.scrollWidth > el.clientWidth + 1) (groups.cut ??= new Set()).add(el.textContent.trim());
        if (box.left < 0 || box.right > document.documentElement.clientWidth) (groups.outside ??= new Set()).add(el.textContent.trim());
      }
      const areas = [...document.querySelectorAll('header, section, #land-mobile-menu')].map((el) => [
        el.id || el.className || el.tagName,
        [...el.querySelectorAll('.land-btn--main')].filter(seen).length,
      ]);
      return {
        groups: Object.fromEntries(Object.entries(groups).map(([k, v]) => [k, [...v]])),
        crowded: areas.filter(([, n]) => n > 1).map(([n]) => n),
        sideways: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      };
    });
  function judge(where, seen) {
    for (const [key, looks] of Object.entries(seen.groups)) {
      if (key === 'cut' || key === 'outside') continue;
      ok(looks.join() === LOOKS[key]?.join(' '), `${where}: "${key}" buttons have their fill, text colour and height`, looks.join(' / '));
    }
    ok(!seen.groups.cut, `${where}: no label is cut off`, seen.groups.cut?.join(', '));
    ok(!seen.groups.outside, `${where}: no button leaves the screen`, seen.groups.outside?.join(', '));
    ok(seen.crowded.length === 0, `${where}: no part shows two filled buttons`, seen.crowded.join(', '));
    ok(seen.sideways <= 0, `${where}: nothing scrolls sideways`, `${seen.sideways} px`);
  }
  judge('landing', await read());

  const hero = await page.evaluate(() => {
    const box = (s) => document.querySelector(s).getBoundingClientRect();
    const buttons = [...document.querySelectorAll('.land-hero__cta .land-btn')];
    return {
      above: box('.land-hero-cmd').bottom <= box('.land-hero__cta').top,
      looks: buttons.map((b) => (b.classList.contains('land-btn--main') ? 'main' : 'second')).join(),
      hrefs: buttons.map((b) => new URL(b.href).pathname).join(),
      icons: buttons.map((b) => b.querySelectorAll('svg').length).join(),
      copy: getComputedStyle(document.querySelector('.land-hero-cmd__copy')).backgroundColor,
    };
  });
  const pre = lang === 'en' ? '' : `/${lang}`;
  ok(hero.above, 'the prompt stands above the buttons');
  ok(hero.looks === 'main,second' && hero.icons === '1,1', 'one filled button, then the second one, an icon in each', `${hero.looks} ${hero.icons}`);
  ok(hero.hrefs === (signedIn ? `${pre}/agents,/CleanSlice/ranch` : `/CleanSlice/ranch,${pre}/register`), 'they lead where they say', hero.hrefs);
  const uneven = await page.evaluate(() => {
    const line = (el, first) => {
      const mark = document.createElement('span');
      mark.style.cssText = 'display:inline-block;width:0;height:0';
      el[first ? 'prepend' : 'append'](mark);
      const y = mark.getBoundingClientRect().bottom;
      mark.remove();
      return y;
    };
    return [...document.querySelectorAll('.land-gh-count')].filter((el) => el.getClientRects().length).map((el) => Math.abs(line(el) - line(el.parentElement, true)));
  });
  ok(uneven.length > 0 && uneven.every((d) => d < 0.1), 'the star count stands on the line of the words beside it', uneven.join(', '));
  ok(!/245, 161, 107/.test(hero.copy), 'the copy control of the prompt bar is quiet', hero.copy);

  await page.screenshot({ path: path.join(OUT, `hero-${lang}-${signedIn ? 'in' : 'out'}-${width}.png`) });
  if (width >= 1280) {
    ok(await page.locator('.land-header__nav').isVisible(), 'the header shows its row of links');
  } else {
    ok(!(await page.locator('.land-header__nav').isVisible()), 'the header has the menu button instead of the row');
    await page.locator('.land-header__burger').click();
    await sleep(500);
    judge('menu', await read());
    await page.screenshot({ path: path.join(OUT, `menu-${lang}-${signedIn ? 'in' : 'out'}-${width}.png`) });
    await page.keyboard.press('Escape');
  }
  await bring(page, '[data-closing-copy]');
  await page.screenshot({ path: path.join(OUT, `closing-${lang}-${signedIn ? 'in' : 'out'}-${width}.png`) });
  const section = await page.evaluate(() => {
    const title = document.querySelector('.land-cta__title');
    const words = document.createRange();
    words.selectNodeContents(title);
    const r = words.getBoundingClientRect();
    return { light: getComputedStyle(document.querySelector('.land-cta')).backgroundImage.includes('radial-gradient'), whole: r.left >= 0 && r.right <= document.documentElement.clientWidth };
  });
  ok(section.light && section.whole, 'the closing section has its light and its title is whole', JSON.stringify(section));
  const link = page.locator('[data-closing-link]');
  ok((await link.locator('svg').count()) === 1 && (await link.boundingBox()).height >= 44, 'its link has an arrow and the height of a finger');
  ok((await link.getAttribute('href')) === `${pre}${signedIn ? '/agents' : '/register'}`, 'the closing section has one link, to the console or the account', await link.getAttribute('href'));

  await goto('/install');
  await sleep(400);
  judge('install guide', await read());
  ok(problems.length === 0, 'no error in the console', distinct(problems).join(' | '));
  await context.close();
}

/** The header at the first width that has the row: every word must fit. */
async function bar({ lang, signedIn }) {
  const name = `[${lang} ${signedIn ? 'signed in' : 'guest'} 1280]`;
  const { context, page, goto } = await visitor({ width: 1280, lang, signedIn });
  await goto('/');
  await page.locator(signedIn ? '.land-header__actions a[href$="/agents"]' : '.land-header__actions .land-gh-count').waitFor();
  await sleep(900);
  const row = await page.evaluate(() => {
    const parts = [...document.querySelector('.land-header__row').children].filter((el) => el.getClientRects().length).map((el) => el.getBoundingClientRect());
    const wrap = document.querySelector('.land-header__row').getBoundingClientRect();
    return { over: Math.round(parts.at(-1).right - wrap.right), gaps: parts.slice(1).map((r, i) => Math.round(r.left - parts[i].right)), free: Math.round(wrap.width) };
  });
  check(row.over <= 0 && row.gaps.every((g) => g >= 8), `${name} the header's row fits`, JSON.stringify(row));
  await page.screenshot({ path: path.join(OUT, `bar-${lang}-${signedIn ? 'in' : 'out'}.png`), clip: { x: 0, y: 0, width: 1280, height: 100 } });
  await context.close();
}

/** Where the account buttons lead when nobody can sign up. */
async function closed({ lang, open }) {
  const name = `[${lang} registration ${open === null ? 'unknown' : 'closed'}]`;
  const { context, page, goto } = await visitor({ lang, open });
  const answered = page.waitForResponse((r) => r.url().endsWith('/settings/auth') && r.request().method() === 'GET');
  await goto('/');
  await answered;
  await sleep(500);
  for (const at of ['[data-hero-account]', '[data-closing-link]']) {
    const [href, text] = await page.locator(at).evaluate((el) => [el.getAttribute('href'), el.textContent.trim()]);
    check(href === `${lang === 'en' ? '' : `/${lang}`}/login` && text === (lang === 'en' ? 'Sign in' : 'Войти'), `${name} ${at} leads to sign-in`, `${text} ${href}`);
  }
  await context.close();
}

// ----------------------------------------------------------- closing section

/** What stands in front, over a grid of points of the panel. */
const covered = (page) =>
  page.evaluate(() => {
    const panel = document.querySelector('.land-cta-prompt__panel');
    const r = panel.getBoundingClientRect();
    const by = new Set();
    let over = 0;
    for (let i = 1; i < 12; i++) {
      for (let j = 1; j < 12; j++) {
        const at = document.elementFromPoint(r.left + (r.width * i) / 12, r.top + (r.height * j) / 12);
        if (!at || panel.contains(at)) continue;
        by.add(at.className?.toString?.() || at.tagName);
      }
    }
    for (const el of document.querySelectorAll('[data-dock-window], [data-testid="analytics-consent"], [data-video-box]')) {
      const o = el.getBoundingClientRect();
      if (o.width && o.left < r.right && o.right > r.left && o.top < r.bottom && o.bottom > r.top) over += 1;
    }
    return { by: [...by], over, inside: r.left >= 0 && r.right <= document.documentElement.clientWidth, height: Math.round(r.height) };
  });

const panelShown = (page) => page.locator('[data-closing-preview]').evaluate((el) => getComputedStyle(el).visibility === 'visible' && Number(getComputedStyle(el).opacity) > 0.95);

async function closing({ lang, width }) {
  const name = `[closing ${lang} ${width}]`;
  const ok = (value, what, detail) => check(value, `${name} ${what}`, detail);
  const { context, page, goto } = await visitor({ width, lang, agent: true });
  await goto('/');
  await hydrated(page);
  await page.locator('.land-hero-cmd__copy').click();
  const [fromHero] = await page.evaluate(() => window.__copied);
  await bring(page, '[data-closing-copy]');
  const button = page.locator('[data-closing-copy]');
  const box = await button.boundingBox();
  const middle = [box.x + box.width / 2, box.y + box.height / 2];

  await page.mouse.move(middle[0], box.y + box.height + 160);
  ok(!(await panelShown(page)), 'no panel until it is asked for');
  // A pointer passing by: 60 ms over the button.
  await page.mouse.move(...middle);
  await sleep(60);
  ok(!(await panelShown(page)), 'a pointer passing by does not flash the panel');
  await sleep(400);
  ok(await panelShown(page), 'the pointer opens the panel');
  await page.screenshot({ path: path.join(OUT, `panel-${lang}-${width}.png`) });
  const panel = await page.locator('.land-cta-prompt__panel').boundingBox();
  ok(panel.y + panel.height <= box.y, 'the panel stands above the button, not over it');
  // Down to up in small steps, across the space between the two.
  for (let y = middle[1]; y > panel.y + 40; y -= 6) await page.mouse.move(middle[0], y);
  await sleep(300);
  ok(await panelShown(page), 'the pointer can go into the panel');
  await page.keyboard.press('Escape');
  await sleep(300);
  ok(!(await panelShown(page)), 'Escape closes it under the pointer');

  await page.mouse.move(5, middle[1]);
  await page.mouse.move(...middle);
  await page.mouse.down();
  await page.mouse.up();
  await page.waitForFunction(() => window.__copied.length === 2);
  const after = await button.boundingBox();
  const said = await page.locator('.land-cta-prompt__labels .is-on').textContent();
  ok(/Copied|Скопировано/.test(said) && after.width === box.width, 'pressed: "Copied", in a button of the same width', `${said} ${box.width} ${after.width}`);
  ok((await page.locator('.land-cta-prompt [aria-live]').textContent()) !== '', 'and it is announced');
  ok((await page.evaluate(() => window.__copied[1])) === fromHero && fromHero.length > 300, "the text is the hero's, to the letter");
  await sleep(2200);
  ok(!/Copied|Скопировано/.test(await page.locator('.land-cta-prompt__labels .is-on').textContent()), '"Copied" goes after two seconds');

  await page.mouse.move(5, 5);
  await page.evaluate(() => document.activeElement?.blur());
  // Tab from what stands before the button in the page.
  await page.evaluate(() => {
    const all = [...document.querySelectorAll('a[href], button')].filter((el) => el.getClientRects().length && el.tabIndex >= 0);
    all[all.indexOf(document.querySelector('[data-closing-copy]')) - 1].focus({ preventScroll: true });
  });
  let hops = 0;
  do {
    await page.keyboard.press('Tab');
    hops += 1;
  } while (hops < 8 && !(await button.evaluate((el) => el === document.activeElement)));
  await sleep(300);
  ok(await panelShown(page), 'keyboard focus opens the panel');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => window.__copied.length === 3);
  ok((await page.evaluate(() => window.__copied[2])) === fromHero, 'Enter copies the same text');
  await page.keyboard.press('Escape');
  await sleep(300);
  ok(!(await panelShown(page)) && (await button.evaluate((el) => el === document.activeElement)), 'Escape closes the panel and keeps the focus');
  await page.evaluate(() => document.activeElement?.blur());

  // What floats over the page: the chat's window, the notice, the small video.
  // The notice lies over the bubble until it is answered.
  await page.locator('[data-dock-bubble]').evaluate((el) => el.click());
  await page.locator('[data-dock-window]').waitFor();
  await page.evaluate(() => {
    const { state } = document.querySelector('#__nuxt').__vue_app__.$nuxt.payload;
    state['$sland-video-wanted'] = true;
    state['$sland-video-mode'] = 'mini';
  });
  await page.locator('[data-video-box]').waitFor();
  await sleep(500);
  // Each is moved to the panel's place, above the button, its layer untouched.
  await page.evaluate(() => {
    const panel = document.querySelector('.land-cta-prompt__panel').getBoundingClientRect();
    for (const el of document.querySelectorAll('[data-dock-window], [data-testid="analytics-consent"], [data-video-box]')) {
      const r = el.getBoundingClientRect();
      el.style.translate = `${panel.left + 40 - r.left}px ${panel.bottom - 4 - r.bottom}px`;
    }
  });
  await sleep(400);
  const at = await button.boundingBox();
  await page.mouse.move(at.x + 12, at.y + at.height / 2);
  await sleep(500);
  const cover = await covered(page);
  ok((await panelShown(page)) && cover.over === 3 && cover.by.length === 0, 'the panel is in front of the chat, the notice and the video', `${cover.over} behind it; in front: ${cover.by.join(', ')}`);
  await page.screenshot({ path: path.join(OUT, `panel-over-${lang}-${width}.png`) });
  await context.close();
}

async function touchScreen({ lang }) {
  const ok = (value, what, detail) => check(value, `[closing ${lang} touch 390] ${what}`, detail);
  const { context, page, goto } = await visitor({ width: 390, height: 844, lang, touch: true });
  await goto('/');
  await hydrated(page);
  await page.locator('.land-hero-cmd__copy').tap();
  await bring(page, '[data-closing-copy]');
  ok(await page.locator('.land-cta-prompt__touch').isVisible(), 'a line under the button says what is copied and where it goes');
  await page.locator('[data-closing-copy]').tap();
  await page.waitForFunction(() => window.__copied.length === 2);
  ok(await page.evaluate(() => window.__copied[0].length > 300 && window.__copied[1] === window.__copied[0]), "the text is the hero's, to the letter");
  ok(!(await page.locator('.land-cta-prompt__panel').isVisible()), 'no panel');
  ok(/Copied|Скопировано/.test(await page.locator('.land-cta-prompt__labels .is-on').textContent()), 'a tap copies');
  await page.screenshot({ path: path.join(OUT, `touch-${lang}.png`) });
  await context.close();
}

async function refused({ lang }) {
  const ok = (value, what, detail) => check(value, `[closing ${lang} refused] ${what}`, detail);
  const { context, page, goto } = await visitor({ width: 390, height: 844, lang, refuse: true });
  await goto('/');
  await hydrated(page);
  await bring(page, '[data-closing-copy]');
  await page.locator('[data-closing-copy]').click();
  const field = page.locator('.land-cta-prompt__field');
  await field.waitFor();
  const state = await field.evaluate((el) => ({ focused: el === document.activeElement, all: el.selectionStart === 0 && el.selectionEnd === el.value.length, length: el.value.length, readonly: el.readOnly }));
  ok(state.focused && state.all && state.readonly && state.length > 300, 'the whole prompt stands selected in a read-only field', JSON.stringify(state));
  ok(!/Copied|Скопировано/.test(await page.locator('.land-cta-prompt__labels .is-on').textContent()), '"Copied" is never shown');
  const sideways = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  ok(sideways <= 0, 'nothing scrolls sideways', `${sideways} px`);
  await page.screenshot({ path: path.join(OUT, `refused-${lang}.png`) });
  await context.close();
}

// ----------------------------------------------------------------- "Built on"

async function stack({ width }) {
  const ok = (value, what, detail) => check(value, `[built on ${width}] ${what}`, detail);
  const { context, page, goto } = await visitor({ width });
  await goto('/');
  await hydrated(page);
  await bring(page, '.land-stack');
  await page.evaluate(() => {
    const all = [...document.querySelectorAll('a[href], button')].filter((el) => el.getClientRects().length && el.tabIndex >= 0);
    all[all.findIndex((el) => el.closest('.land-stack')) - 1].focus({ preventScroll: true });
  });
  const stops = [];
  for (let i = 0; i < 12; i++) {
    await page.keyboard.press('Tab');
    await sleep(120);
    const stop = await page.evaluate(() => {
      const el = document.activeElement;
      const row = el?.closest('.land-stack__marquee');
      if (!row) return null;
      const a = el.getBoundingClientRect();
      const b = row.getBoundingClientRect();
      return {
        name: el.textContent.trim(),
        href: el.href,
        whole: a.left >= b.left - 1 && a.right <= b.right + 1 && a.right <= innerWidth && a.top >= 0 && a.bottom <= innerHeight,
        mask: getComputedStyle(row).maskImage,
        moving: row.getAnimations({ subtree: true }).filter((x) => x.animationName).length,
      };
    });
    if (stop) stops.push(stop);
    else if (stops.length) break;
  }
  ok(stops.length === 5 && stops.every((s, i) => s.name === SITES[i][0] && s.href === SITES[i][1]), 'five stops, five names', JSON.stringify(stops.map((s) => s.name)));
  ok(stops.every((s) => s.whole && s.mask === 'none' && s.moving === 0), 'each name is whole and stands still while it has the focus', JSON.stringify(stops.filter((s) => !s.whole || s.mask !== 'none' || s.moving)));
  const back = await page.evaluate(() => {
    document.activeElement?.blur();
    return document.querySelector('.land-stack__marquee').scrollLeft;
  });
  ok(back === 0, 'without focus the row is back at its start', `${back} px`);

  for (const [name, url] of SITES) {
    const link = page.locator(`.land-stack a[href="${url}"]`).first();
    const [tab] = await Promise.all([context.waitForEvent('page'), link.evaluate((el) => el.click())]);
    await tab.waitForLoadState();
    ok(tab.url() === url && page.url().startsWith(APP), `${name} opens its site in a new tab`, tab.url());
    await tab.close();
  }

  // A name of a repeated set, under the pointer.
  await page.bringToFront();
  await bring(page, '.land-stack');
  const spot = await page.evaluate(() => {
    const row = document.querySelector('.land-stack__marquee').getBoundingClientRect();
    return { x: row.left + row.width / 2, y: row.top + row.height / 2 };
  });
  await page.mouse.move(spot.x, spot.y);
  await sleep(200);
  const read = () => page.evaluate(() => document.querySelector('.land-stack__marquee > :nth-child(2) a').getBoundingClientRect().left);
  const first = await read();
  await sleep(500);
  ok(Math.abs((await read()) - first) < 0.5, 'the row stands still under the pointer');
  const repeats = await page.evaluate(() => {
    const sets = [...document.querySelectorAll('.land-stack__marquee > div')];
    return sets.slice(1).every((s) => s.getAttribute('aria-hidden') === 'true' && [...s.querySelectorAll('a')].every((a) => a.tabIndex === -1)) && sets.length === 3 && !sets[0].hasAttribute('aria-hidden');
  });
  ok(repeats, 'the repeats are hidden from the keyboard and a screen reader');
  const [tab] = await Promise.all([context.waitForEvent('page'), page.locator('.land-stack__marquee > :nth-child(2) a').first().evaluate((el) => el.click())]);
  await tab.waitForLoadState();
  ok(tab.url() === SITES[0][1], 'a repeated name opens the same site', tab.url());
  await context.close();
}

// --------------------------------------------------------------- less motion

async function still({ width, lang }) {
  const ok = (value, what, detail) => check(value, `[less motion ${lang} ${width}] ${what}`, detail);
  const { context, page, goto } = await visitor({ width, lang, still: true, height: width < 600 ? 844 : 900 });
  await goto('/');
  await hydrated(page);
  await bring(page, '.land-stack');
  const names = await page.evaluate(() =>
    [...document.querySelectorAll('.land-stack a')]
      .filter((a) => a.getClientRects().length)
      .map((a) => {
        const r = a.getBoundingClientRect();
        return { name: a.textContent.trim(), whole: r.left >= 0 && r.right <= document.documentElement.clientWidth };
      }),
  );
  ok(names.length === 5 && names.every((n) => n.whole), 'all five names are on the screen at once', JSON.stringify(names));
  await page.screenshot({ path: path.join(OUT, `still-${lang}-${width}.png`) });
  await bring(page, '[data-closing-copy]');
  const moving = await page.evaluate(() =>
    document
      .getAnimations()
      .filter((a) => a.playState === 'running' && a.effect?.target?.closest?.('.land-stack, .land-cta, .land-btn'))
      .map((a) => a.effect.target.className),
  );
  ok(moving.length === 0, 'nothing in the row, the closing section and the buttons moves', moving.join(', '));
  await context.close();
}

// ------------------------------------------------------------------ contrast

/** The least contrast between the words and any point behind them. */
async function contrast({ phone }) {
  const { context, page, goto } = await visitor(phone ? { width: 390, height: 844, lang: 'ru', touch: true } : { agent: true });
  await goto('/');
  await hydrated(page);
  await page.locator('.land-hero__cta .land-gh-count').waitFor();
  await sleep(1800);
  await page.addStyleTag({ content: '.e2e-bare { color: transparent !important; text-decoration: none !important; } .e2e-bare svg { visibility: hidden; }' });
  const canvas = await context.newPage();
  await canvas.goto('about:blank');
  // A tab in the background is photographed as it was some frames ago.
  await page.bringToFront();
  // The whole screen is photographed and the place cut out here: asked for a
  // small clip of a scrolled page, Chrome sometimes gives another strip.
  const measure = (png, clip, ink, factor) =>
    canvas.evaluate(
      async ({ data, clip, ink, factor }) => {
        const image = new Image();
        image.src = `data:image/png;base64,${data}`;
        await image.decode();
        const c = Object.assign(document.createElement('canvas'), { width: Math.floor(clip.width), height: Math.floor(clip.height) });
        const g = c.getContext('2d');
        g.drawImage(image, -Math.ceil(clip.x), -Math.ceil(clip.y));
        const { data: px } = g.getImageData(0, 0, c.width, c.height);
        const lum = (rgb) => {
          const [r, gr, b] = rgb.map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
          return 0.2126 * r + 0.7152 * gr + 0.0722 * b;
        };
        const text = lum(ink.map((v) => Math.min(255, v * factor)));
        let least = 99;
        for (let i = 0; i < px.length; i += 4) {
          const back = lum([px[i], px[i + 1], px[i + 2]]);
          least = Math.min(least, (Math.max(text, back) + 0.05) / (Math.min(text, back) + 0.05));
        }
        return Math.round(least * 100) / 100;
      },
      { data: png.toString('base64'), clip, ink, factor },
    );
  /** `hover`: how much brighter the element gets under the pointer, or none. */
  async function words(selector, where, hover) {
    const at = page.locator(selector).first();
    const box = await at.boundingBox();
    // Without a button's round ends and rim.
    const clip = hover ? { x: box.x + 22, y: box.y + 8, width: box.width - 44, height: box.height - 16 } : box;
    const ink = await at.evaluate((el) => getComputedStyle(el).color.match(/[\d.]+/g).slice(0, 3).map(Number));
    await at.evaluate((el) => el.classList.add('e2e-bare'));
    for (const [state, factor] of [['at rest', 1], ...(hover ? [['under the pointer', hover]] : [])]) {
      if (factor === 1) await page.mouse.move(2, 2);
      else await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await sleep(500);
      const least = await measure(await page.screenshot(), clip, ink, factor);
      check(least >= 4.5, `[contrast ${phone ? 390 : 1440}] ${where} ${state}: ${least} to 1`);
    }
    await at.evaluate((el) => el.classList.remove('e2e-bare'));
  }
  if (!phone) {
    await words('.land-hero__cta .land-btn--main', "the hero's main button, over the beam", 1.07);
    await words('.land-hero__cta .land-btn--second', "the hero's second button, over the beam", 1.35);
    await words('.land-header__actions .land-btn--main', "the header's button", 1.07);
  }
  await bring(page, '[data-closing-copy]');
  if (phone) await words('.land-cta-prompt__touch', 'the line under the button, over the light');
  else await words('[data-closing-copy]', 'the closing button', 1.07);
  await words('.land-cta__lede', 'the closing sentence, over the light');
  await words('[data-closing-link]', 'the closing link, over the light');
  await context.close();
}

// ---------------------------------------------------------- what is recorded

async function counted() {
  const { context, page, goto } = await visitor({});
  await goto('/');
  await hydrated(page);
  await page.locator('.land-hero-cmd__copy').click();
  await page.locator('[data-install-pick="manual"]').click();
  await page.locator('.land-hero-cmd__copy').click();
  await bring(page, '[data-closing-copy]');
  await page.locator('[data-closing-copy]').click();
  const fromHero = await page.evaluate(() => window.__copied[0]);
  await goto('/install');
  await hydrated(page);
  await page.locator('[data-install-agent-copy]').click();
  await page.waitForFunction(() => window.__copied.length === 1);
  check((await page.evaluate(() => window.__copied[0])) === fromHero, "[recorded] the install guide's prompt is the hero's, to the letter");
  await page.locator('.land-cmd__copy').click();
  await sleep(4500);
  await context.close();
  const events = readFileSync(EVENTS, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l).event).filter((e) => e?.event === 'install_prompt_copied');
  const places = events.map((e) => e.properties?.place).join();
  check(places === 'hero,closing,guide', '[recorded] three copies of the prompt, each with its place, and no shell command', places);
}

// ---------------------------------------------------------------------- run

const collector = spawn(process.execPath, [fileURLToPath(new URL('../../047-app-product-analytics/e2e/collector.mjs', import.meta.url)), String(COLLECTOR_PORT), EVENTS], { stdio: 'ignore' });
await sleep(500);

const jobs = [['counted', 'counted', () => counted()], ['contrast', 'contrast', () => contrast({ phone: false })], ['contrast', 'contrast phone', () => contrast({ phone: true })]];
for (const lang of ['en', 'ru']) {
  for (const signedIn of [false, true]) {
    for (const width of [1440, 1024, 768, 390]) jobs.push(['look', `look ${lang} ${signedIn} ${width}`, () => look({ lang, signedIn, width })]);
    jobs.push(['bar', `bar ${lang} ${signedIn}`, () => bar({ lang, signedIn })]);
  }
  for (const width of [1440, 1024]) jobs.push(['closing', `closing ${lang} ${width}`, () => closing({ lang, width })]);
  for (const open of [false, null]) jobs.push(['look', `registration ${lang} ${open}`, () => closed({ lang, open })]);
  jobs.push(['closing', `touch ${lang}`, () => touchScreen({ lang })], ['closing', `refused ${lang}`, () => refused({ lang })]);
  jobs.push(['still', `still ${lang} 390`, () => still({ lang, width: 390 })]);
}
jobs.push(['still', 'still en 1440', () => still({ lang: 'en', width: 1440 })]);
for (const width of [1440, 390]) jobs.push(['stack', `stack ${width}`, () => stack({ width })]);

const queue = jobs.filter(([part]) => !only || part === only);
try {
  // The copies are recorded by one browser alone, first: the other parts copy
  // as well, and their events must not be among those counted here.
  while (queue[0]?.[0] === 'counted') await queue.shift()[2]().catch((e) => check(false, 'counted stopped', String(e).slice(0, 300)));
  await Promise.all(
    Array.from({ length: 5 }, async () => {
      for (let job = queue.shift(); job; job = queue.shift()) {
        await job[2]().catch((e) => check(false, `${job[1]} stopped`, String(e?.stack ?? e).slice(0, 400)));
      }
    }),
  );
} finally {
  await browser.close();
  collector.kill();
}
console.log(`\nlanding: ${passed}/${passed + failures.length} passed${failures.length ? `\nFAILED:\n  ${failures.join('\n  ')}` : ''}`);
process.exit(failures.length ? 1 : 0);
