// RANCH-40: how long a page change takes in the admin console.
//
//   PLAYWRIGHT_CORE=<dir> node specs/045-admin-fast-navigation/e2e/transitions.mjs
//
//   DELAY_MS=3000     how long every API answer is held in the slow rounds
//   ROUNDS=3          how many times the whole walk is repeated, slow
//   LIMIT_MS=300      the longest a click may leave the old page on screen
//   --only=/chats     one destination (and the page it is reached from)
//   --no-fast         skip the last round, which runs without a delay
//
// What is measured, per page change, inside the page:
//
//   frame    from the click to the old page being off the screen
//   content  from the click to nothing on the new page saying "loading"
//   filled   from the click to no request open and nothing loading
//   false    the new page said "empty" or "not found" before any answer
//
// Rounds 2 and up are return visits: every page has been seen, so `content`
// there is how long a page already loaded takes to show what is known.
// The last round holds nothing back and lists what each page asked for and
// how long each answer took.
//
// It fails (exit 1) when a frame is over the limit or a false state is seen.
// Run on a build without the fix it must fail: that is the complaint.
import { writeFileSync } from "node:fs";
import path from "node:path";
import {
  ADMIN,
  API,
  OUT,
  OWNER,
  close,
  delayApi,
  ensureOwner,
  launch,
  newPerson,
  seed,
  settle,
  signIn,
  sleep,
} from "./lib.mjs";

const DELAY_MS = Number(process.env.DELAY_MS ?? 3000);
const ROUNDS = Number(process.env.ROUNDS ?? 3);
const LIMIT_MS = Number(process.env.LIMIT_MS ?? 300);
// The leading slash may be left out (`--only=chats`, `E2E_ONLY=chats`): Git
// Bash on Windows rewrites anything that looks like a path, arguments and
// environment alike, so `/chats` arrives there as something else.
const only =
  process.env.E2E_ONLY ??
  process.argv.find((a) => a.startsWith("--only="))?.slice("--only=".length) ??
  null;
const ONLY = only === null ? null : only.startsWith("/") ? only : `/${only}`;
const FAST = !process.argv.includes("--no-fast");

/** Pages the menu does not link to, reached by address. */
function extraDestinations(made) {
  const extra = ["/agents/create", "/templates/create", "/llms/create", "/mcps/create"];
  if (made.userId) extra.push(`/users/${made.userId}`, `/users/${made.userId}/edit`);
  if (made.llmId) extra.push(`/llms/${made.llmId}/edit`);
  return extra;
}

/** Every address the console itself links to from its menu and its settings. */
async function discover(page) {
  const read = (insideContent) =>
    page.evaluate((inside) => {
      const header = document.querySelector("header.h-11") ?? document.querySelector("header");
      const content = header?.nextElementSibling ?? null;
      return [...document.querySelectorAll('a[href^="/"]')]
        .filter((a) => (content?.contains(a) ?? false) === inside)
        .map((a) => new URL(a.href).pathname);
    }, insideContent);

  const menu = (await read(false)).filter((p) => p !== "/" && !p.startsWith("/login"));
  await page.goto(`${ADMIN}/settings`);
  await settle(page);
  const settings = (await read(true)).filter((p) => p.startsWith("/settings/"));
  return [...new Set([...menu, ...settings])];
}

/**
 * One page change, timed where it happens. The old page's root is marked; the
 * frame is the moment it is gone. A page that keeps its root across the
 * change is taken as changed at the first thing drawn after the address did.
 */
function navigate(page, href, timeout) {
  return page.evaluate(
    ({ href, timeout }) =>
      new Promise((resolve) => {
        const header = document.querySelector("header.h-11") ?? document.querySelector("header");
        const wrap = header?.nextElementSibling;
        const router = document.querySelector("#__nuxt")?.__vue_app__?.config.globalProperties.$router;
        if (!wrap || !router) return resolve({ error: "no layout or router on this page" });

        const from = location.pathname;
        wrap.firstElementChild?.setAttribute("data-e2e-old", "1");
        const api = window.__e2eApi;
        const answeredAtClick = api.answered;

        let drawnAfterAddress = null;
        const observer = new MutationObserver(() => {
          if (drawnAfterAddress === null && location.pathname !== from) {
            drawnAfterAddress = performance.now();
          }
        });
        observer.observe(wrap, { childList: true, subtree: true });

        const out = { frame: null, content: null, filled: null, false: null, sawLoading: false };
        let quietFrames = 0;
        const start = performance.now();
        void router.push(href);

        const tick = () => {
          const now = performance.now();
          const gone = !document.querySelector("[data-e2e-old]");
          if (out.frame === null) {
            if (gone) out.frame = now - start;
            else if (drawnAfterAddress !== null) out.frame = drawnAfterAddress - start;
          }
          if (out.frame !== null) {
            const loading = !!wrap.querySelector('[data-load-state="loading"]');
            if (loading) out.sawLoading = true;
            if (!loading && out.content === null) out.content = now - start;
            if (loading) out.content = null;
            if (out.false === null && api.answered === answeredAtClick) {
              const empty = wrap.querySelector('[data-load-state="empty"]');
              const text = wrap.innerText ?? "";
              const said = /not found|not available/i.exec(text);
              if (empty) out.false = "empty before any answer";
              else if (said) out.false = `"${said[0]}" before any answer`;
            }
            if (!loading && api.open === 0) {
              quietFrames += 1;
              if (quietFrames === 1) out.filled = now - start;
              if (quietFrames >= 12) return done();
            } else {
              quietFrames = 0;
              out.filled = null;
            }
          }
          if (now - start > timeout) return done();
          requestAnimationFrame(tick);
        };
        const done = () => {
          observer.disconnect();
          document.querySelector("[data-e2e-old]")?.removeAttribute("data-e2e-old");
          resolve({ ...out, path: location.pathname });
        };
        requestAnimationFrame(tick);
      }),
    { href, timeout },
  );
}

const ms = (value) => (value === null || value === undefined ? "  never" : `${Math.round(value)}`.padStart(7));

function table(title, rows) {
  console.log(`\n${title}`);
  console.log(`${"destination".padEnd(34)}  frame content  filled  note`);
  for (const r of rows) {
    console.log(
      `${r.href.padEnd(34)}${ms(r.frame)}${ms(r.content)}${ms(r.filled)}  ${r.note ?? ""}`,
    );
  }
}

async function main() {
  const token = await ensureOwner();
  const made = await seed(token);
  for (const note of made.notes) console.log(`seed: could not make ${note}`);

  await launch();
  const page = await newPerson();
  await signIn(page, OWNER);

  let destinations = [...(await discover(page)), ...extraDestinations(made)];
  console.log(`found: ${destinations.join(" ")}`);
  if (ONLY) destinations = destinations.filter((d) => d === ONLY);
  if (destinations.length === 0) throw new Error("nothing to visit");
  console.log(`${destinations.length} destinations, ${ROUNDS} slow rounds at ${DELAY_MS} ms, limit ${LIMIT_MS} ms`);

  // Where every walk starts from: a page that is quiet once loaded.
  const HOME = "/settings/auth";
  const timeout = DELAY_MS * 6 + 15000;
  const report = { delayMs: DELAY_MS, limitMs: LIMIT_MS, admin: ADMIN, slow: [], fast: [] };
  const failures = [];

  await page.goto(`${ADMIN}${HOME}`);
  await settle(page);

  for (let round = 1; round <= ROUNDS; round += 1) {
    await delayApi(page, DELAY_MS);
    const rows = [];
    for (const href of [...destinations, HOME]) {
      if (new URL(page.url()).pathname === href) continue;
      const got = await navigate(page, href, timeout);
      if (got.error) throw new Error(`${href}: ${got.error}`);
      const notes = [];
      if (got.frame === null || got.frame > LIMIT_MS) {
        notes.push("SLOW FRAME");
        failures.push(`round ${round} ${href}: frame ${got.frame === null ? "never" : Math.round(got.frame)} ms`);
      }
      if (got.false) {
        notes.push(got.false);
        failures.push(`round ${round} ${href}: ${got.false}`);
      }
      if (round > 1 && got.sawLoading) notes.push("placeholder on a return visit");
      if (got.path !== href) notes.push(`-> ${got.path}`);
      rows.push({ round, href, ...got, note: notes.join("; ") });
      // Let whatever the page still has open finish before the next click.
      await settle(page, 100);
    }
    report.slow.push(...rows);
    table(`Round ${round}, every answer held ${DELAY_MS} ms${round > 1 ? " (return visits)" : ""}`, rows.filter((r) => r.href !== HOME));
  }

  if (FAST) {
    await delayApi(page, 0);
    const open = new Map();
    let current = null;
    const taken = new Map();
    page.on("request", (req) => {
      if (req.url().startsWith(API)) open.set(req, { at: Date.now(), href: current });
    });
    const finish = (req) => {
      const started = open.get(req);
      if (!started || !started.href) return;
      open.delete(req);
      const list = taken.get(started.href) ?? [];
      list.push({
        request: `${req.method()} ${req.url().slice(API.length).replace(/\?.*$/, "")}`,
        ms: Date.now() - started.at,
      });
      taken.set(started.href, list);
    };
    page.on("requestfinished", finish);
    page.on("requestfailed", finish);

    const rows = [];
    for (const href of [...destinations, HOME]) {
      if (new URL(page.url()).pathname === href) continue;
      current = href;
      const got = await navigate(page, href, timeout);
      await settle(page, 100);
      const requests = taken.get(href) ?? [];
      rows.push({ href, ...got, requests, note: `${requests.length} requests` });
    }
    current = null;
    report.fast = rows;
    table("Last round, nothing held back", rows.filter((r) => r.href !== HOME));

    const slowOnes = rows
      .flatMap((r) => r.requests.map((q) => ({ href: r.href, ...q })))
      .filter((q) => q.ms > 1000 && !/\/stream$/.test(q.request));
    console.log("\nSlow on their own (over 1000 ms):");
    if (slowOnes.length === 0) console.log("  none");
    for (const q of slowOnes) console.log(`  ${q.href}  ${q.request}  ${q.ms} ms`);
  }

  const problems = page.problems.splice(0);
  if (problems.length) {
    console.log(`\nPage errors (${problems.length}):`);
    for (const p of [...new Set(problems)].slice(0, 20)) console.log(`  ${p}`);
  }
  report.problems = problems;
  report.failures = failures;

  const file = path.join(OUT, `transitions-${Date.now()}.json`);
  writeFileSync(file, JSON.stringify(report, null, 2));
  console.log(`\nreport: ${file}`);

  const frames = report.slow.map((r) => r.frame).filter((f) => f !== null);
  const worst = frames.length ? Math.round(Math.max(...frames)) : null;
  console.log(
    `\n${failures.length === 0 ? "PASS" : "FAIL"}: ${report.slow.length} page changes, worst frame ${worst ?? "never"} ms, ${failures.length} over the limit or false`,
  );
  for (const f of failures.slice(0, 40)) console.log(`  ${f}`);

  await close();
  process.exit(failures.length === 0 ? 0 : 1);
}

main().catch(async (err) => {
  console.error(err);
  await close().catch(() => {});
  await sleep(50);
  process.exit(2);
});
