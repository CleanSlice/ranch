// Does the landing load as fast as before? (RANCH-117, SC-010)
//
//   node specs/052-first-impression/e2e/load.mjs <baseline> <branch>
//   node specs/052-first-impression/e2e/load.mjs http://localhost:3010 http://localhost:3000
//
// Two production builds of the app, v0.3.209 and the branch, started with the
// same settings, on a machine that does nothing else. They take turns, so what
// disturbs one disturbs the other; a new profile and the same limits per load.
// Five loads each at 1440 px, where the largest element is the hero's video at
// about 3 s. Thirteen at 390 px: there it is a text at about 0.7 s, and single
// loads of one build differ by a third, so a median of five decides nothing.
// Fails when the branch's largest element is later than 1.05 of the baseline,
// or when more moves by itself.
//
//   PLAYWRIGHT_DIR  a directory with playwright-core (or playwright) installed
//   CHROME          default the installed Chrome
import { createRequire } from 'node:module';
import path from 'node:path';

const need = createRequire(path.join(process.env.PLAYWRIGHT_DIR ?? process.cwd(), 'package.json'));
const { chromium } = (() => {
  try {
    return need('playwright-core');
  } catch {
    return need('playwright');
  }
})();
const CHROME = process.env.CHROME ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const [baseline, branch] = process.argv.slice(2);
if (!baseline || !branch) {
  console.error('usage: load.mjs <baseline address> <branch address>');
  process.exit(2);
}
const WIDTHS = [
  { width: 1440, loads: 5, settle: 3500 },
  { width: 390, loads: 13, settle: 1000 },
];
const median = (list) => [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)];

const browser = await chromium.launch({ executablePath: CHROME, ignoreDefaultArgs: ['--hide-scrollbars'] });

async function load(address, { width, settle }) {
  const context = await browser.newContext({ viewport: { width, height: width < 600 ? 844 : 900 }, locale: 'en-GB', colorScheme: 'dark' });
  // Nothing outside the two builds answers, so neither waits for a network.
  await context.route((url) => url.origin !== new URL(address).origin, (route) => route.abort());
  await context.addInitScript(() => {
    window.__load = { lcp: 0, what: '', cls: 0 };
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) Object.assign(window.__load, { lcp: e.startTime, what: `${e.element?.tagName ?? '?'}.${e.element?.className ?? ''}` });
    }).observe({ type: 'largest-contentful-paint', buffered: true });
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) if (!e.hadRecentInput) window.__load.cls += e.value;
    }).observe({ type: 'layout-shift', buffered: true });
  });
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  await cdp.send('Network.enable');
  await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 40, downloadThroughput: (10 * 1024 * 1024) / 8, uploadThroughput: (5 * 1024 * 1024) / 8 });
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  await page.goto(address, { waitUntil: 'load' });
  await page.waitForTimeout(settle);
  const seen = await page.evaluate(() => window.__load);
  await context.close();
  return seen;
}

let failed = false;
for (const at of WIDTHS) {
  const { width, loads } = at;
  const seen = { baseline: [], branch: [] };
  await load(baseline, at);
  await load(branch, at);
  for (let i = 0; i < loads; i++) {
    // Whichever went second goes first next time.
    for (const which of i % 2 ? ['branch', 'baseline'] : ['baseline', 'branch']) {
      seen[which].push(await load(which === 'branch' ? branch : baseline, at));
    }
  }
  const [was, is] = [seen.baseline, seen.branch].map((runs) => ({
    lcp: Math.round(median(runs.map((r) => r.lcp))),
    cls: Number(median(runs.map((r) => r.cls)).toFixed(4)),
    all: runs.map((r) => Math.round(r.lcp)).join(' '),
    what: runs.at(-1).what.slice(0, 60),
  }));
  const ok = is.lcp > 0 && was.lcp > 0 && is.lcp <= was.lcp * 1.05 && is.cls <= was.cls;
  failed ||= !ok;
  console.log(`${ok ? 'PASS' : 'FAIL'} ${width} px: largest element ${was.lcp} -> ${is.lcp} ms (${(is.lcp / was.lcp).toFixed(3)}), movement ${was.cls} -> ${is.cls}`);
  console.log(`     baseline ${was.all}  ${was.what}\n     branch   ${is.all}  ${is.what}`);
}
await browser.close();
process.exit(failed ? 1 : 0);
