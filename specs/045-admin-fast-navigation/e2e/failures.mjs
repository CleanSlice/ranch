// RANCH-40: a request that fails is said, not hidden.
//
//   PLAYWRIGHT_CORE=<dir> node specs/045-admin-fast-navigation/e2e/failures.mjs
//
// For a handful of pages the request the page lives on is made to fail
// (answered 500 in the browser, by request interception), and the page must:
//
//   - say it could not be loaded, with a "Try again";
//   - not read as an empty list or as "not found";
//   - leave the menu working: the next page is on screen within LIMIT_MS;
//   - fill in when "Try again" is pressed and the request is let through.
//
// Then two more things a page that does not wait has to get right:
//
//   - a refresh that fails behind rows already on screen leaves the rows and
//     says so in one line;
//   - a second click right after the first wins, and nothing of the first
//     page is drawn.
//
// Pictures go to E2E_OUT/shots, never into the repository.
import { mkdirSync } from "node:fs";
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

const LIMIT_MS = Number(process.env.LIMIT_MS ?? 300);
const SHOTS = path.join(OUT, "shots");
mkdirSync(SHOTS, { recursive: true });

const results = [];
function check(name, ok, detail = "") {
  results.push({ name, ok: !!ok, detail });
  console.log(`${ok ? "  ok  " : "  FAIL"} ${name}${detail ? `  (${detail})` : ""}`);
  return !!ok;
}

// One matcher per API path, kept: a route is taken off by the same function
// it was put on with, and a second function that matches the same thing is
// not that function.
const matchers = new Map();
/** GET requests to exactly this API path, with or without a query. */
function only(apiPath) {
  if (!matchers.has(apiPath)) {
    matchers.set(apiPath, (url) => url.origin + url.pathname === `${API}${apiPath}`);
  }
  return matchers.get(apiPath);
}

async function fail(page, apiPath) {
  await page.route(only(apiPath), (route) => {
    if (route.request().method() !== "GET") return route.continue();
    return route.fulfill({
      status: 500,
      contentType: "application/json",
      body: JSON.stringify({ success: false, message: "e2e: made to fail" }),
    });
  });
}
const heal = (page, apiPath) => page.unroute(only(apiPath));

const go = (page, href) =>
  page.evaluate((to) => {
    const router = document.querySelector("#__nuxt")?.__vue_app__?.config.globalProperties.$router;
    void router.push(to);
  }, href);

/** What the content area of the page shows right now. */
const look = (page) =>
  page.evaluate(() => {
    const header = document.querySelector("header.h-11") ?? document.querySelector("header");
    const wrap = header?.nextElementSibling;
    const states = [...(wrap?.querySelectorAll("[data-load-state]") ?? [])].map((el) =>
      el.getAttribute("data-load-state"),
    );
    return {
      path: location.pathname,
      states,
      text: wrap?.innerText ?? "",
      heading: wrap?.querySelector("h1")?.innerText ?? "",
      retry: !![...(wrap?.querySelectorAll("button") ?? [])].find((b) => /try again/i.test(b.innerText)),
      refreshFailed: !!wrap?.querySelector("[data-refresh-failed]"),
      rows: wrap?.querySelectorAll("tbody tr").length ?? 0,
    };
  });

/** How long the old page stays on screen after going to `href`. */
function frameTime(page, href) {
  return page.evaluate(
    (to) =>
      new Promise((resolve) => {
        const header = document.querySelector("header.h-11") ?? document.querySelector("header");
        const wrap = header?.nextElementSibling;
        const router = document.querySelector("#__nuxt")?.__vue_app__?.config.globalProperties.$router;
        wrap.firstElementChild?.setAttribute("data-e2e-old", "1");
        const start = performance.now();
        void router.push(to);
        const tick = () => {
          const now = performance.now();
          if (!document.querySelector("[data-e2e-old]")) return resolve(now - start);
          if (now - start > 5000) return resolve(null);
          requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      }),
    href,
  );
}

async function clickRetry(page) {
  await page.evaluate(() => {
    const header = document.querySelector("header.h-11") ?? document.querySelector("header");
    const wrap = header?.nextElementSibling;
    [...wrap.querySelectorAll("button")].find((b) => /try again/i.test(b.innerText))?.click();
  });
}

const SAYS_EMPTY = /no \w+ yet|not found|no chats here|create your first/i;
const HOME = "/settings/auth";

async function main() {
  const token = await ensureOwner();
  const made = await seed(token);
  await launch();
  const page = await newPerson();
  await signIn(page, OWNER);
  await page.goto(`${ADMIN}${HOME}`);
  await settle(page);

  // ── A failed first load ───────────────────────────────────────────────
  const cases = [
    { href: "/users", api: "/users", what: "the users list" },
    { href: "/chats", api: "/chats", what: "the chats list" },
    { href: "/api-keys", api: "/api-keys", what: "the API keys list" },
    { href: "/templates", api: "/templates", what: "the templates list" },
    { href: "/sessions", api: "/integrations/accounts", what: "the sessions list" },
    ...(made.userId
      ? [{ href: `/users/${made.userId}/edit`, api: `/users/${made.userId}`, what: "a user's edit page" }]
      : []),
    ...(made.llmId
      ? [{ href: `/llms/${made.llmId}/edit`, api: `/llms/${made.llmId}`, what: "a credential's edit page" }]
      : []),
  ];

  for (const c of cases) {
    console.log(`\n${c.what} (${c.href})`);
    await fail(page, c.api);
    await go(page, c.href);
    await settle(page, 300);
    let seen = await look(page);
    await page.screenshot({ path: path.join(SHOTS, `failed-${c.href.replace(/[^a-z0-9]+/gi, "-")}.png`) });

    check("says it could not be loaded", seen.states.includes("failed") && /could not be loaded/i.test(seen.text), seen.states.join(","));
    check("offers Try again", seen.retry);
    check("does not read as empty or not found", !seen.states.includes("empty") && !SAYS_EMPTY.test(seen.text), SAYS_EMPTY.exec(seen.text)?.[0] ?? "");

    const away = await frameTime(page, HOME);
    check(`the menu still works: next page within ${LIMIT_MS} ms`, away !== null && away <= LIMIT_MS, `${away === null ? "never" : Math.round(away)} ms`);
    await settle(page, 100);

    await go(page, c.href);
    await settle(page, 300);
    seen = await look(page);
    check("failed again on coming back, not empty", seen.states.includes("failed") && !seen.states.includes("empty"));

    await heal(page, c.api);
    await clickRetry(page);
    await settle(page, 300);
    seen = await look(page);
    check("Try again fills the page", !seen.states.includes("failed") && !seen.states.includes("loading"), seen.states.join(","));

    await go(page, HOME);
    await settle(page, 100);
    for (const p of page.problems.splice(0)) {
      // The 500 this script answers with is the one error it expects.
      if (!/500|made to fail|Request failed/i.test(p)) check("no other error on the page", false, p);
    }
  }

  // ── A refresh that fails behind rows on screen ────────────────────────
  console.log("\na refresh that fails behind rows already shown (/users)");
  await go(page, "/users");
  await settle(page, 300);
  const before = await look(page);
  check("the users list has rows", before.rows > 0, `${before.rows} rows`);
  await go(page, HOME);
  await settle(page, 100);
  await fail(page, "/users");
  await go(page, "/users");
  await settle(page, 300);
  const behind = await look(page);
  await page.screenshot({ path: path.join(SHOTS, "refresh-failed-users.png") });
  check("the rows stay", behind.rows === before.rows && behind.states.includes("shown"), `${behind.rows} rows, ${behind.states.join(",")}`);
  check("one line says the refresh failed", behind.refreshFailed);
  check("it is not the full failed state", !behind.states.includes("failed"));
  await heal(page, "/users");
  await clickRetry(page);
  await settle(page, 300);
  check("Try again clears the line", !(await look(page)).refreshFailed);
  page.problems.splice(0);

  // ── A second click right after the first ──────────────────────────────
  console.log("\na second click 100 ms after the first");
  await go(page, HOME);
  await settle(page, 100);
  await delayApi(page, 2000);
  await go(page, "/chats");
  await sleep(100);
  const second = await frameTime(page, "/api-keys");
  check(`the second page is on screen within ${LIMIT_MS} ms`, second !== null && second <= LIMIT_MS, `${second === null ? "never" : Math.round(second)} ms`);
  await settle(page, 400);
  const landed = await look(page);
  check("it is the second page", landed.path === "/api-keys" && /api keys/i.test(landed.heading), `${landed.path} "${landed.heading}"`);
  check("nothing of the first page is drawn", !/conversation history/i.test(landed.text));
  await delayApi(page, 0);

  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
  for (const f of failed) console.log(`  FAILED: ${f.name}${f.detail ? `  (${f.detail})` : ""}`);
  await close();
  process.exit(failed.length === 0 ? 0 : 1);
}

main().catch(async (err) => {
  console.error(err);
  await close().catch(() => {});
  process.exit(2);
});
