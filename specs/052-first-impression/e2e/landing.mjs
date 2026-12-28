// The landing's buttons, connection scheme, closing prompt and "Built on"
// (RANCH-117, User Stories 1, 4, 5 and 7; quickstart parts 2 and 3).
//
//   node specs/052-first-impression/e2e/landing.mjs
//   node specs/052-first-impression/e2e/landing.mjs --only closing
//
// Parts: look (both languages, signed out and in, four widths, `/` and
// `/install`), bar (the header at 1280 px), scheme, lights, closing, stack,
// still (less motion), contrast, counted.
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
async function visitor({ width = 1440, height = 900, lang = 'en', signedIn = false, open = true, hold = 0, agent = false, refuse = false, touch = false, still = false, stars = 417, scale = 1 } = {}) {
  const context = await browser.newContext({
    viewport: { width, height },
    deviceScaleFactor: scale,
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
  await page.addInitScript((signedIn) => {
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
        // For a guest the words stay too, and the header's buttons: signed in,
        // both change their words with the session.
        if (!signedIn) {
          for (const words of document.querySelectorAll('.land-btn[href*="github.com"] > span')) buttons.push(place(words));
          buttons.push(...[...document.querySelector('.land-header__actions').children].map(place));
        }
        const [x, y] = place(demo).split(',');
        window.__places.push([...buttons, `${x},${y}`].join(' | '));
        window.__words.push(cta.innerText.replace(/\s+/g, ' ').trim());
      }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }, signedIn);
  await goto('/');
  await page.evaluate(() => (window.__places.length = window.__words.length = 0));
  const wanted = signedIn ? '.land-hero__cta a[href$="/agents"]' : '.land-hero__cta a[href$="/register"]';
  await page.locator(wanted).waitFor({ timeout: 15000 });
  await page.waitForFunction(() => document.querySelectorAll('.land-hero__cta .land-gh-count[aria-label]').length === 1, null, { timeout: 15000 });
  await sleep(300);
  const places = distinct(await page.evaluate(() => window.__places));
  const words = distinct(await page.evaluate(() => window.__words));
  ok(words.length >= 2 && !/417/.test(words[0]) && /417/.test(words.at(-1)), 'the hero was watched from before the answers to after them', words.join('  ->  '));
  // Offsets are whole pixels, so a place may read one more or less.
  const [first, ...later] = places.map((at) => at.match(/\d+/g).map(Number));
  const stays = later.every((at) => at.length === first.length && at.every((n, i) => Math.abs(n - first[i]) <= 1));
  ok(stays, 'nothing in the hero and the header moves when the session, the registration setting and the stars arrive', places.join('  ->  '));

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
  const { context, page, goto } = await visitor({ width: 1280, lang, signedIn, stars: 12345 });
  await goto('/');
  await page.locator(signedIn ? '.land-header__actions a[href$="/agents"]' : '.land-header__actions .land-gh-count[aria-label]').waitFor();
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

// ------------------------------------------------------------------ scheme

const texts = Object.fromEntries(['en', 'ru'].map((lang) => [lang, JSON.parse(readFileSync(fileURLToPath(new URL(`../../../app/slices/common/i18n/locales/${lang}.json`, import.meta.url)), 'utf8')).connections]));

/** Scrolls through the section as a reader does. Is all of it to be seen then? */
async function arrives(page) {
  await page.evaluate(async () => {
    const section = document.querySelector('.land-conn');
    section.scrollIntoView({ block: 'start', behavior: 'instant' });
    for (let y = 0; y < section.offsetHeight; y += 300) {
      await new Promise((r) => setTimeout(r, 80));
      window.scrollBy({ top: 300, behavior: 'instant' });
    }
  });
  await bring(page, '.land-conn__hub');
  return page
    .waitForFunction(() => [...document.querySelectorAll('.land-conn [data-reveal]')].every((el) => getComputedStyle(el).opacity === '1'), null, { timeout: 5000 })
    .then(() => true, () => false);
}

/** The lines and lights as they are painted, in loud colours. The boxes of the
 *  lines are measured in scheme(); an empty box passes there. */
async function drawing({ lang, width, scale }) {
  const name = `[drawing ${lang} ${width}, ${Math.round(scale * 100)} %]`;
  const ok = (value, what, detail) => check(value, `${name} ${what}`, detail);
  // The section fits the window whole: a part cut out of the page is drawn anew,
  // between the pixels. The scrollbar goes, as it does in a screenshot.
  const { context, page, goto } = await visitor({ width, lang, scale, height: 1900 });
  await goto('/');
  await hydrated(page);
  await page.addStyleTag({
    content: `html { scrollbar-width: none; }
      .land-header, .analytics-consent { visibility: hidden !important; }
      .land-conn { --conn-line: #0f0 !important; }
      .e2e-dark .land-conn__trace i { visibility: hidden !important; }
      .e2e-full .land-conn__trace i::after { inset: 0 !important; width: auto !important; height: auto !important; margin: -9px !important; offset-path: none !important; opacity: 1 !important; background: #f0f !important; animation: none !important; }`,
  });
  await arrives(page);
  await page.waitForFunction(() => !document.querySelector('.land-conn').hasAttribute('data-fx-paused'));
  const section = page.locator('.land-conn');
  const shot = async (cls, phase) => {
    await section.evaluate((el, { cls, phase }) => {
      el.classList.remove('e2e-dark', 'e2e-full');
      if (cls) el.classList.add(cls);
      for (const a of document.getAnimations()) if (a.effect?.target?.closest?.('.land-conn__trace')) a.currentTime = a.effect.getComputedTiming().delay + 7000 * phase;
    }, { cls, phase });
    return (await page.screenshot()).toString('base64');
  };
  const [dark, full, lit] = [await shot('e2e-dark', 0), await shot('e2e-full', 0), await shot('', 0.06)];
  await section.evaluate((el) => el.classList.remove('e2e-dark', 'e2e-full'));
  const seen = await page.evaluate(
    async ({ dark, full, lit }) => {
      const pixels = async (data) => {
        const image = new Image();
        image.src = `data:image/png;base64,${data}`;
        await image.decode();
        const c = Object.assign(document.createElement('canvas'), { width: image.width, height: image.height });
        const g = c.getContext('2d');
        g.drawImage(image, 0, 0);
        return { d: g.getImageData(0, 0, c.width, c.height).data, w: c.width, h: c.height };
      };
      const [line, all, now] = await Promise.all([dark, full, lit].map(pixels));
      const box = document.querySelector('.land-conn').getBoundingClientRect();
      const k = devicePixelRatio;
      // At 110 or 125 % a browser may spread any thin border over two pixels.
      const solid = Number.isInteger(k) ? 150 : 90;
      const green = (x, y, much) => {
        const i = (y * line.w + x) * 4;
        return line.d[i + 1] - Math.max(line.d[i], line.d[i + 2]) > much;
      };
      const around = (x, y, reach, much) => {
        for (let b = -reach; b <= reach; b++) for (let a = -reach; a <= reach; a++) if (x + a >= 0 && x + a < line.w && y + b >= 0 && y + b < line.h && green(x + a, y + b, much)) return true;
        return false;
      };
      // Both ends of every line, a few pixels before what it runs into.
      const at = (el) => el.getBoundingClientRect();
      const hub = at(document.querySelector('.land-conn__hub'));
      const pill = at(document.querySelector('.land-conn__group--gains .land-conn__title'));
      const wide = innerWidth >= 1024;
      const ends = [];
      for (const card of document.querySelectorAll('.land-conn__card')) {
        const c = at(card);
        const l = at(card.querySelector('.land-conn__trace'));
        const left = c.left < hub.left || !wide;
        const middle = c.top + c.height / 2;
        const other = Math.abs(l.top - middle) < 2 ? l.bottom : l.top;
        const what = card.textContent.trim();
        if (wide) ends.push([what, left ? c.right + 5 : c.left - 5, middle], [`${what}, at the hub`, left ? hub.left - 5 : hub.right + 5, other]);
        else ends.push([what, c.left - 5, middle], [`${what}, at the hub`, l.left, card.closest('.land-conn__group--ways') ? hub.top - 5 : hub.bottom + 10]);
      }
      [...document.querySelectorAll('.land-conn__round')].map(at).forEach((r, i) => {
        if (wide) ends.push([`round icon ${i + 1}`, r.left + r.width / 2, r.top - 5]);
        else ends.push([`round icon ${i + 1}`, r.left - 5, r.top + r.height / 2]);
      });
      if (wide) ends.push(['the hub, downwards', hub.left + hub.width / 2, hub.bottom + 12], ["the owner's heading", pill.left + pill.width / 2, pill.top - 5]);
      const reach = Math.ceil(2 * k);
      const loose = ends.filter(([, x, y]) => !around(Math.round(x * k), Math.round(y * k), reach, solid)).map(([what]) => what);

      const within = (r, x, y) => x > r.left - 1 && x < r.right + 1 && y > r.top - 1 && y < r.bottom + 1;
      let lines = 0;
      let bare = 0;
      let beside = 0;
      let glow = 0;
      let hairs = 0;
      for (let y = Math.ceil(box.top * k); y < box.bottom * k; y++) {
        for (let x = 0; x < line.w; x++) {
          const [X, Y] = [x / k, y / k];
          // A quarter of the line's strength: what is paler cannot be seen.
          if (green(x, y, 64) && !around(x, y, reach, solid)) hairs++;
          const i = (y * line.w + x) * 4;
          const more = (of, much) => of.d[i] - line.d[i] > much && of.d[i + 2] - line.d[i + 2] > much / 2;
          // The line down from the hub and the edge of the owner's heading carry no light.
          if (green(x, y, solid) && !(wide && (within(pill, X, Y) || (Y > hub.bottom && Y < pill.top)))) {
            lines++;
            if (all.d[i + 2] < 90) bare++;
          } else if ((more(all, 24) || more(now, 24)) && !around(x, y, reach, 40)) beside++;
          if (more(now, 60)) glow++;
        }
      }
      return { ends: ends.length, loose, lines, bare, beside, glow, hairs };
    },
    { dark, full, lit },
  );
  ok(seen.ends === (width >= 1024 ? 23 : 21) && seen.loose.length === 0 && seen.hairs === 0, 'every line is painted up to both its ends, and nothing beside it', JSON.stringify(seen));
  ok(seen.lines > 900 && seen.bare <= seen.lines * (Number.isInteger(scale) ? 0.02 : 0.1), 'a light can pass along the whole of every line', JSON.stringify(seen));
  ok(seen.glow > 20 && seen.beside === 0, 'lights are to be seen, on the lines and nowhere beside them', JSON.stringify(seen));
  await context.close();
}

/** Where the light stands on every line, frame by frame. On a phone the lines
 *  of a group lie on one another, so there one is watched at a time. */
async function lights({ lang, width }) {
  const name = `[lights ${lang} ${width}]`;
  const ok = (value, what, detail) => check(value, `${name} ${what}`, detail);
  const wide = width >= 1024;
  const { context, page, goto } = await visitor({ width, lang, height: wide ? 1000 : 1900 });
  await goto('/');
  await hydrated(page);
  await page.addStyleTag({
    content: `html { scrollbar-width: none; }
      .land-header, .analytics-consent { visibility: hidden !important; }
      .e2e-loud { --conn-line: #0f0 !important; }
      .e2e-dark .land-conn__trace i, .land-conn__trace.e2e-out i { visibility: hidden !important; }`,
  });
  await arrives(page);
  await page.evaluate(() => {
    document.querySelector('.land-conn__scheme').scrollIntoView({ block: 'center', behavior: 'instant' });
    window.__lights = () => document.getAnimations().filter((a) => a.effect?.target?.closest?.('.land-conn__trace'));
  });
  await page.waitForFunction(() => !document.querySelector('.land-conn').hasAttribute('data-fx-paused') && window.__lights().length > 0);
  const box = await page.locator('.land-conn__scheme').boundingBox();
  const clip = { x: 0, y: Math.floor(box.y), width, height: Math.ceil(box.height) + 1 };
  const shot = async () => (await page.screenshot({ clip })).toString('base64');
  const dress = (names) => page.locator('.land-conn').evaluate((el, names) => (el.className = `land-conn ${names}`), names);

  await page.evaluate(() => window.__lights().forEach((a) => a.pause()));
  await dress('e2e-dark e2e-loud');
  const loud = await shot();
  await dress('e2e-dark');
  const dark = await shot();
  await dress('');
  // The points of every line that are to be seen, a pixel apart, in the order
  // the light is to pass them, and which of them are too near to a corner.
  const lines = await page.evaluate(
    async ({ loud, dark, top, wide }) => {
      window.__pixels = async (data) => {
        const image = new Image();
        image.src = `data:image/png;base64,${data}`;
        await image.decode();
        const c = Object.assign(document.createElement('canvas'), { width: image.width, height: image.height });
        const g = c.getContext('2d', { willReadFrequently: true });
        g.drawImage(image, 0, 0);
        const { data: d } = g.getImageData(0, 0, c.width, c.height);
        return (x, y, of) => d[(Math.floor(y) * c.width + Math.floor(x)) * 4 + of] ?? 0;
      };
      const at = await window.__pixels(loud);
      window.__dark = await window.__pixels(dark);
      const square = (list) => list.flatMap((a) => list.map((b) => [a, b]));
      const near = square([-1, 0, 1]);
      const about = square([-2, -1, 0, 1, 2]);
      window.__lines = [...document.querySelectorAll('.land-conn__trace')].map((el) => {
        const r = el.getBoundingClientRect();
        const css = getComputedStyle(el);
        const x = parseFloat(getComputedStyle(el, '::after').insetInlineStart) || 0;
        const X = (v) => (css.direction === 'rtl' ? r.right - v : r.left + v);
        const Y = (v) => (css.getPropertyValue('--up').trim() === '1' ? r.bottom - v : r.top + v) - top;
        // Along the middle of a line one pixel wide.
        const low = Math.max(r.height - 0.5, 0.5);
        const stops = [[0, 0.5], [x + 0.5, 0.5], [x + 0.5, low], [r.width, low]];
        const points = [];
        stops.slice(1).forEach(([toX, toY], i) => {
          const [fromX, fromY] = stops[i];
          const long = Math.round(Math.abs(toX - fromX) + Math.abs(toY - fromY));
          for (let s = 0; s < long; s++) points.push([X(fromX + ((toX - fromX) * s) / long), Y(fromY + ((toY - fromY) * s) / long)]);
        });
        const bends = r.width > 2 && r.height > 2 ? [x, x + r.height].filter((s) => s > 0) : [];
        const line = points.map(([px, py], s) => ({ px, py, bend: bends.some((b) => Math.abs(b - s) < 16) }));
        // Written from the card on a wide screen and from the hub on a phone.
        const ways = Boolean(el.closest('.land-conn__group--ways'));
        if (ways !== wide) line.reverse();
        const seen = line.map(({ px, py, bend }) => bend || near.some(([a, b]) => at(px + a, py + b, 1) - Math.max(at(px + a, py + b, 0), at(px + a, py + b, 2)) > 90));
        return line.slice(seen.indexOf(true), seen.lastIndexOf(true) + 1);
      });
      window.__lit = async (data) => {
        const now = await window.__pixels(data);
        return window.__lines.map((line) => {
          const on = [];
          let glow = 0;
          line.forEach(({ px, py, bend }, s) => {
            if (bend) return;
            // A browser smooths a line's own corner a little differently each time: up to 27.
            const more = ([a, b]) => now(px + a, py + b, 0) - window.__dark(px + a, py + b, 0);
            if (!near.some((by) => more(by) > 40)) return;
            on.push(s);
            glow = Math.max(glow, about.reduce((sum, by) => sum + more(by), 0));
          });
          if (!on.length) return null;
          const whole = line.slice(on[0], on.at(-1) + 1).filter((p) => !p.bend).length === on.length;
          return { from: on[0], to: on.at(-1), whole, glow };
        });
      };
      return [...document.querySelectorAll('.land-conn__trace')].map((el, i) => ({ name: el.parentElement.textContent.trim().split(/\s{2,}/)[0], bends: window.__lines[i].map((p) => p.bend) }));
    },
    { loud, dark, top: clip.y, wide },
  );

  await page.evaluate(() => window.__lights().forEach((a) => (a.currentTime = 0)));
  const first = await page.evaluate((data) => window.__lit(data), await shot());
  ok(first.every((l) => l === null), 'no light stands on a line at the moment they are switched on', JSON.stringify(first));

  // A light is on its line at one end of its cycle: at the start, or at the end when it runs backwards.
  const STEP = wide ? 50 : 100;
  const SPAN = 2900;
  const wrong = [];
  const speeds = [];
  const glows = [];
  for (const only of wide ? [null] : [0, 4, 8, 9, 10]) {
    await page.evaluate((only) => document.querySelectorAll('.land-conn__trace').forEach((el, i) => el.classList.toggle('e2e-out', only !== null && i !== only)), only);
    const frames = [];
    for (let t = 0; t <= SPAN; t += STEP) {
      await page.evaluate(({ t, SPAN }) => window.__lights().forEach((a) => {
        const { delay, direction, duration } = a.effect.getTiming();
        a.currentTime = delay + (direction === 'reverse' ? duration - SPAN - 1 : 0) + t;
      }), { t, SPAN });
      frames.push(await page.evaluate((data) => window.__lit(data), await shot()));
    }
    for (const [i, line] of lines.entries()) {
      if (only !== null && i !== only) continue;
      const run = frames.map((frame, n) => ({ ...frame[i], n, on: frame[i] !== null })).filter((f) => f.on);
      const [start, end] = [line.bends.indexOf(false), line.bends.lastIndexOf(false)];
      const say = (what) => wrong.push(`${line.name} (${start} to ${end} px): ${what}; ${run.map((f) => `${f.n * STEP}:${f.from}-${f.to}`).join(' ')}`);
      if (!run.length) {
        say('no light at all');
        continue;
      }
      const slack = (STEP / 1000) * 260 + 16;
      if (run.at(-1).n - run[0].n + 1 !== run.length) say('goes out on the way');
      if (run.some((f) => !f.whole)) say('is in two places at once');
      if (run.some((f, k) => k > 0 && (f.from < run[k - 1].from - 1 || f.to < run[k - 1].to - 1))) say('goes back');
      if (run[0].from > start + 1 || run[0].to > start + slack) say('does not come from behind its start');
      if (run.at(-1).to < end - 1 || run.at(-1).from < end - slack) say('does not leave behind its end');
      // Pixels a second, by its two edges while they are on a straight part.
      const steps = run.slice(1).flatMap((f, k) =>
        ['from', 'to'].map((e) => [run[k][e], f[e]]).filter(([a, b]) => Math.min(a, b) > start + 1 && Math.max(a, b) < end - 1 && !line.bends.slice(Math.min(a, b) - 2, Math.max(a, b) + 3).includes(true)),
      );
      glows.push(...run.filter((f) => f.from > start + 1 && f.to < end - 1).map((f) => f.glow));
      // A line of 30 px gives too few of them to judge by.
      if (steps.length > 7) speeds.push(Math.round((steps.reduce((sum, [a, b]) => sum + b - a, 0) / steps.length) * (1000 / STEP)));
    }
  }
  // And through the rest of the cycle, where no light may come back.
  await page.evaluate(() => document.querySelectorAll('.land-conn__trace').forEach((el) => el.classList.remove('e2e-out')));
  for (let t = SPAN; t < 7000; t += 200) {
    await page.evaluate((t) => window.__lights().forEach((a) => {
      const { delay, direction, duration } = a.effect.getTiming();
      a.currentTime = delay + (direction === 'reverse' ? duration - 1 - t : t);
    }), t);
    (await page.evaluate((data) => window.__lit(data), await shot())).forEach((l, i) => l && wrong.push(`${lines[i].name}: is lit again at ${t}`));
  }
  ok(wrong.length === 0, 'every light comes from behind one end of its line, goes one way and leaves behind the other', wrong.join('\n    '));
  ok(speeds.length >= (wide ? 9 : 3) && Math.max(...speeds) <= Math.min(...speeds) * 1.1, 'all lights go at one speed', speeds.join(', '));
  ok(Math.min(...glows) > Math.max(...glows) * 0.75, 'no light gets paler on its way: no other line lies over it', `${Math.min(...glows)} to ${Math.max(...glows)}`);
  await context.close();
}

/** Which lights move: where each of them stands now, and again a little later.
 *  A pause takes hold with the next frame. */
const moved = async (page) => {
  await sleep(150);
  const read = () => page.evaluate(() => document.getAnimations().filter((a) => a.effect?.target?.closest?.('.land-conn')).map((a) => a.currentTime));
  const before = await read();
  await sleep(250);
  const after = await read();
  return { all: after.length, moving: after.filter((t, i) => t !== before[i]).length };
};

async function scheme({ lang, width }) {
  const name = `[scheme ${lang} ${width}]`;
  const ok = (value, what, detail) => check(value, `${name} ${what}`, detail);
  const { context, page, goto, problems } = await visitor({ width, lang, height: width < 1024 ? 844 : 900 });
  // Before any script: the lines are in what the server sent.
  const html = await (await context.request.get(`${APP}${lang === 'en' ? '/' : '/ru'}`)).text();
  ok((html.match(/class="[^"]*land-conn__trace/g) ?? []).length === 12 && /class="land-conn"[^>]*data-fx-paused|data-fx-paused[^>]*class="land-conn"/.test(html), "the server's page has all twelve lines, at rest");
  await goto('/');
  await hydrated(page);
  ok((await moved(page)).all === 0, 'there are no lights while the section is off the screen');
  // The section is laid out late, so its height is a guess when a link passes it.
  await page.evaluate(() => document.querySelector('a[href$="#platform"]').click());
  await sleep(1500);
  const past = await page.evaluate(() => Math.round(document.getElementById('platform').getBoundingClientRect().top));
  ok(past >= -2 && past <= 120, "a link to the next section stops at its heading", `${past} px`);
  ok(await arrives(page), 'everything in the section arrives as the reader scrolls through it');

  // What a screen reader is given: every name once.
  const tree = await page.locator('.land-conn').ariaSnapshot();
  const t = texts[lang];
  const names = [...Object.keys(t).filter((k) => /^(way|agent|with|gain)_/.test(k)).map((k) => t[k]), t.ways, t.works, t.gains, t.hub_note, 'A2A, HTTP API', 'Anthropic, OpenAI', 'MCP'];
  const lines = tree.split('\n').map((l) => l.trim());
  const times = (n) => lines.filter((l) => l.replace(/^- (listitem|heading|paragraph|text|button)?:?\s*/, '').replace(/"|\[level=\d\]/g, '').trim().split(/(?<=\S)\s(?=A2A,|Anthropic,|MCP$)/).includes(n)).length;
  ok(names.length === 22 && names.every((n) => times(n) === 1), 'every name is read once', `${names.filter((n) => times(n) !== 1).join(', ')}\n${tree}`);

  // Where the lines end, by the edges they must meet.
  const loose = await page.evaluate(() => {
    const at = (el) => el.getBoundingClientRect();
    const near = (a, b) => Math.abs(a - b) <= 1.5;
    const hub = at(document.querySelector('.land-conn__hub'));
    const wide = innerWidth >= 1024;
    const bad = [];
    for (const [side, group] of [['left', 'ways'], ['right', 'works']]) {
      const reached = [];
      for (const card of document.querySelectorAll(`.land-conn__group--${group} .land-conn__card`)) {
        const c = at(card);
        const l = at(card.querySelector('.land-conn__trace'));
        const middle = c.top + c.height / 2;
        const ends = near(l.top, middle) || near(l.bottom, middle);
        const meets = wide
          ? (side === 'left' ? near(l.left, c.right) && near(l.right, hub.left) : near(l.right, c.left) && near(l.left, hub.right)) && (near(l.top, middle) ? l.bottom : l.top) > hub.top && (near(l.top, middle) ? l.bottom : l.top) < hub.bottom
          : near(l.right, c.left) && l.left > hub.left && (group === 'ways' ? l.bottom >= hub.top && l.bottom < hub.bottom : l.top <= hub.bottom && l.top > hub.top);
        if (!ends || !meets) bad.push(card.textContent.trim());
        reached.push(near(l.top, middle) ? l.bottom : l.top);
      }
      if (wide && reached.some((y, i) => i && y - reached[i - 1] < 6)) bad.push(`the lines of ${group} touch at the hub`);
    }
    const pill = at(document.querySelector('.land-conn__group--gains .land-conn__title'));
    const rounds = [...document.querySelectorAll('.land-conn__round')].map(at);
    [...document.querySelectorAll('.land-conn__gain .land-conn__trace')].forEach((el, i) => {
      const l = at(el);
      const r = rounds[i];
      const x = r.left + r.width / 2;
      const meets = wide
        ? near(l.bottom, r.top) && (near(l.left, x) || near(l.right, x)) && l.top > pill.top && l.top < pill.bottom
        : near(l.right, x) && l.bottom > r.top && l.bottom < r.bottom && (i === 0 ? l.left > hub.left && l.top < pill.top : l.left < rounds[i - 1].right);
      if (!meets) bad.push(`round icon ${i + 1}`);
    });
    return bad;
  });
  ok(loose.length === 0, 'the box of every line ends at its card and at the hub', loose.join(', '));

  const fits = await page.evaluate(() => ({
    sideways: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    // Every piece of text against the card, pill or column it stands in.
    cut: [...document.querySelectorAll('.land-conn__card, .land-conn__title, .land-conn__agents li, .land-conn__gain, .land-conn__note')].filter((el) => {
      const box = el.getBoundingClientRect();
      const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      const words = document.createRange();
      let out = box.left < 0 || box.right > document.documentElement.clientWidth;
      while (walk.nextNode()) {
        words.selectNodeContents(walk.currentNode);
        for (const r of words.getClientRects()) out ||= r.left < box.left - 1 || r.right > box.right + 1 || r.top < box.top - 1 || r.bottom > box.bottom + 1;
      }
      return out;
    }).map((el) => el.textContent.trim()),
  }));
  ok(fits.sideways <= 0 && fits.cut.length === 0, 'nothing is cut off or scrolls sideways', JSON.stringify(fits));
  await page.locator('.land-conn').screenshot({ path: path.join(OUT, `scheme-${lang}-${width}.png`) });

  // The lights, and the only stop of the keyboard.
  const stops = await page.evaluate(() => [...document.querySelectorAll('.land-conn :is(a[href], button, input, [tabindex])')].filter((el) => el.getClientRects().length && el.tabIndex >= 0).length);
  const button = page.locator('[data-conn-pause]');
  ok(stops === 1 && (await button.getAttribute('aria-label')) === t.pause, 'one stop for the keyboard, named', `${stops} ${await button.getAttribute('aria-label')}`);
  await bring(page, '.land-conn__hub');
  const running = await moved(page);
  ok(running.all >= 12 && running.moving === running.all, 'the lights run on the screen', JSON.stringify(running));
  await button.focus();
  await page.keyboard.press('Enter');
  const held = await moved(page);
  ok(held.moving === 0 && (await button.getAttribute('aria-label')) === t.resume, 'the button stops them', JSON.stringify(held));
  await button.evaluate((el) => el.click());
  ok((await moved(page)).moving === running.all, 'and lets them go on');
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => window.__hidden });
    window.__hidden = true;
    document.dispatchEvent(new Event('visibilitychange'));
  });
  ok((await moved(page)).all === 0, 'they are gone in a hidden tab');
  await page.evaluate(() => {
    window.__hidden = false;
    document.dispatchEvent(new Event('visibilitychange'));
  });
  ok((await moved(page)).moving === running.all, 'and come back when it is shown');
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
  await sleep(300);
  ok((await moved(page)).all === 0, 'they are gone again off the screen');
  await bring(page, '.land-conn__hub');
  ok((await page.locator('.land-header__link.is-active').count()) === 0, 'no link of the header is lit');
  const numbers = await page.evaluate(() => [...document.querySelectorAll('section > .land-wrap > header .land-num, .land-cta .land-eyebrow .land-num')].map((el) => el.textContent.trim()).join());
  ok(numbers === '02,03,04,05,06', 'the sections are numbered 02 to 06', numbers);
  ok(problems.length === 0, 'no error in the console', distinct(problems).join(' | '));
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
  await bring(page, '.land-conn__hub');
  const lights = await page.evaluate(() => ({
    running: document.getAnimations().filter((a) => a.playState === 'running' && a.effect?.target?.closest?.('.land-conn')).length,
    lines: [...document.querySelectorAll('.land-conn__trace')].filter((el) => el.getClientRects().length && ['borderTopWidth', 'borderBottomWidth'].some((side) => getComputedStyle(el, '::after')[side] === '1px')).length,
    lit: [...document.querySelectorAll('.land-conn__trace i')].filter((el) => el.getClientRects().length).length,
    button: document.querySelector('[data-conn-pause]').getClientRects().length,
  }));
  ok(lights.running === 0 && lights.lines === 12 && lights.lit === 0 && lights.button === 0, 'the scheme shows its lines, no lights and nothing to pause', JSON.stringify(lights));
  await page.locator('.land-conn').screenshot({ path: path.join(OUT, `scheme-still-${lang}-${width}.png`) });
  // A contrast theme hides the button, so nothing may move there for anyone.
  await page.emulateMedia({ forcedColors: 'active', reducedMotion: 'no-preference' });
  await sleep(300);
  const themed = await page.evaluate(() => [document.getAnimations().filter((a) => a.effect?.target?.closest?.('.land-conn')).length, document.querySelector('[data-conn-pause]').getClientRects().length]);
  ok(themed.join() === '0,0', 'a contrast theme has no lights and no button', themed.join());
  await context.close();
}

// ------------------------------------------------------------------ contrast

/** The least contrast between the words and any point behind them. */
async function contrast({ phone }) {
  const { context, page, goto } = await visitor(phone ? { width: 390, height: 844, lang: 'ru', touch: true } : { agent: true });
  await goto('/');
  await hydrated(page);
  await page.locator('.land-hero__cta .land-gh-count[aria-label]').waitFor();
  await sleep(1800);
  await page.addStyleTag({ content: '.e2e-bare { color: transparent !important; text-decoration: none !important; } .e2e-bare svg, li.e2e-bare::before { visibility: hidden; }' });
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
  await bring(page, '.land-conn__hub');
  await sleep(900);
  for (const [at, where] of [
    ['.land-conn__group--ways .land-conn__title', "a group's heading"],
    ['.land-conn__name', "a card's name"],
    ['.land-conn__group--ways .land-conn__detail', "a card's detail"],
    ['.land-conn__agents li', 'an agent on the hub'],
    ['.land-conn__note', 'the sentence on the hub'],
    ['.land-conn__group--gains .land-conn__title', "the owner's heading"],
    ['.land-conn__gain:last-child', "a round icon's caption"],
  ]) {
    await bring(page, at);
    await words(at, `the scheme: ${where}`);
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
  for (const width of [1440, 1024, 768, 390]) jobs.push(['scheme', `scheme ${lang} ${width}`, () => scheme({ lang, width })]);
  for (const width of [1440, 1024]) jobs.push(['closing', `closing ${lang} ${width}`, () => closing({ lang, width })]);
  for (const open of [false, null]) jobs.push(['look', `registration ${lang} ${open}`, () => closed({ lang, open })]);
  jobs.push(['closing', `touch ${lang}`, () => touchScreen({ lang })], ['closing', `refused ${lang}`, () => refused({ lang })]);
  jobs.push(['still', `still ${lang} 390`, () => still({ lang, width: 390 })]);
}
jobs.push(['still', 'still en 1440', () => still({ lang: 'en', width: 1440 })]);
// The sizes Windows gives a laptop's screen too: a line then falls between pixels.
for (const [lang, width, scale] of [['en', 1440, 1], ['ru', 1024, 1], ['ru', 1280, 1.5], ['en', 1536, 1.25], ['en', 1745, 1.1], ['ru', 390, 2], ['en', 768, 1]]) {
  jobs.push(['scheme', `drawing ${lang} ${width}`, () => drawing({ lang, width, scale })]);
}
for (const [lang, width] of [['en', 1440], ['ru', 1024], ['en', 390]]) jobs.push(['lights', `lights ${lang} ${width}`, () => lights({ lang, width })]);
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
