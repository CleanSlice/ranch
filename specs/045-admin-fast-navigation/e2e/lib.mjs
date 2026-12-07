// RANCH-40 browser check: shared plumbing.
//
// Everything here drives a LOCAL scratch stack: the API of a branch on a
// database of its own and the admin console beside it (README.md says how to
// start them). The accounts are throwaway ones this file creates; the model
// key it stores is a made-up string. Nothing secret is read or printed.
//
//   E2E_API          the API                    (default http://localhost:3340)
//   E2E_ADMIN        the admin console          (default http://localhost:3140)
//   PLAYWRIGHT_CORE  a directory that has `playwright-core` installed
//   CHROME           a Chromium binary          (default: the installed Chrome)
//   E2E_OUT          where reports go           (default <tmp>/ranch-045-e2e)
//
// Reports and screenshots never go into the repository.
import { createRequire } from "node:module";
import { mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

export const API = process.env.E2E_API ?? "http://localhost:3340";
export const ADMIN = process.env.E2E_ADMIN ?? "http://localhost:3140";

export const OWNER = { name: "Olga Owner", email: "owner@e2e.test", password: "e2e-owner-pass-40" };
export const SECOND = { name: "Adam Admin", email: "admin@e2e.test", password: "e2e-admin-pass-40" };
/** Not a key of anything: the API stores it and nothing here ever calls a model. */
const FAKE_MODEL_KEY = "e2e-not-a-real-key";

const { chromium } = createRequire(
  path.join(process.env.PLAYWRIGHT_CORE ?? process.cwd(), "package.json"),
)("playwright-core");

const DEFAULT_CHROME =
  process.platform === "win32"
    ? "C:/Program Files/Google/Chrome/Application/chrome.exe"
    : process.platform === "darwin"
      ? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
      : "/usr/bin/google-chrome";

export const OUT = path.resolve(process.env.E2E_OUT ?? path.join(tmpdir(), "ranch-045-e2e"));
mkdirSync(OUT, { recursive: true });

export const WIDE = { width: 1440, height: 900 };
export const PHONE = { width: 390, height: 844 };

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// ── The API, as a person with a token ──────────────────────────────────

export async function api(pathname, { method = "GET", body, token } = {}) {
  const res = await fetch(`${API}${pathname}`, {
    method,
    headers: {
      "x-ranch-console": "admin",
      ...(body !== undefined ? { "content-type": "application/json" } : {}),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  let json = null;
  try {
    json = await res.json();
  } catch {
    // no body
  }
  const data = json && typeof json === "object" && "data" in json ? json.data : json;
  return { status: res.status, ok: res.ok, data, raw: json };
}

async function login(account) {
  const res = await api("/auth/login", {
    method: "POST",
    body: { email: account.email, password: account.password },
  });
  if (!res.ok) throw new Error(`login ${account.email}: ${res.status}`);
  return res.data.accessToken;
}

/** The Owner exists (created through the first-run init route when it does not). */
export async function ensureOwner() {
  const status = await api("/setup/status");
  if (status.data?.requiresInit) {
    const made = await api("/setup/init", { method: "POST", body: OWNER });
    if (!made.ok) throw new Error(`init: ${made.status} ${JSON.stringify(made.raw)}`);
  }
  return login(OWNER);
}

const rows = (res) => (Array.isArray(res.data) ? res.data : (res.data?.items ?? []));

/**
 * One of what the pages list, so that fewer of them are empty by accident,
 * and the ids of the two records whose detail and edit pages are walked.
 * What could not be made is said and left out: an empty list is still a page
 * whose transition can be timed.
 */
export async function seed(token) {
  const made = { userId: null, llmId: null, notes: [] };

  const users = await api("/users", { token });
  let second = rows(users).find((u) => u.email === SECOND.email);
  if (!second) {
    const res = await api("/users", { method: "POST", token, body: { ...SECOND, role: "Admin" } });
    if (res.ok) second = res.data;
    else made.notes.push(`user: ${res.status}`);
  }
  made.userId = second?.id ?? null;

  const llms = await api("/llms", { token });
  let llm = rows(llms)[0];
  if (!llm) {
    const res = await api("/llms", {
      method: "POST",
      token,
      body: {
        provider: "claude",
        model: "claude-sonnet-4-5",
        apiKey: FAKE_MODEL_KEY,
        supportsChat: true,
        supportsEmbedding: false,
      },
    });
    if (res.ok) llm = res.data;
    else made.notes.push(`llm: ${res.status}`);
  }
  made.llmId = llm?.id ?? null;

  return made;
}

// ── The browser ────────────────────────────────────────────────────────

let browser;

export async function launch() {
  browser = await chromium.launch({ executablePath: process.env.CHROME || DEFAULT_CHROME });
  return browser;
}

export async function close() {
  await browser?.close();
}

/**
 * A browser of its own. Before any page script runs it starts counting the
 * requests to the API that are open and the ones that have answered, so a
 * measurement taken inside the page knows whether the server has spoken yet.
 */
export async function newPerson(viewport = WIDE) {
  const ctx = await browser.newContext({ viewport });
  await ctx.addInitScript((apiOrigin) => {
    const state = { open: 0, answered: 0 };
    window.__e2eApi = state;
    const mine = (url) => typeof url === "string" && url.startsWith(apiOrigin);
    const realFetch = window.fetch;
    window.fetch = function (input, init) {
      const url = typeof input === "string" ? input : (input?.url ?? "");
      if (!mine(url)) return realFetch.call(this, input, init);
      state.open += 1;
      const done = () => {
        state.open -= 1;
        state.answered += 1;
      };
      return realFetch.call(this, input, init).then(
        (res) => {
          done();
          return res;
        },
        (err) => {
          done();
          throw err;
        },
      );
    };
    const realOpen = XMLHttpRequest.prototype.open;
    const realSend = XMLHttpRequest.prototype.send;
    XMLHttpRequest.prototype.open = function (method, url, ...rest) {
      this.__e2eMine = mine(String(url));
      return realOpen.call(this, method, url, ...rest);
    };
    XMLHttpRequest.prototype.send = function (...args) {
      if (this.__e2eMine) {
        state.open += 1;
        this.addEventListener("loadend", () => {
          state.open -= 1;
          state.answered += 1;
        });
      }
      return realSend.apply(this, args);
    };
  }, API);
  const page = await ctx.newPage();
  page.problems = [];
  page.on("pageerror", (err) => page.problems.push(`pageerror: ${err.message}`));
  page.on("console", (msg) => {
    if (msg.type() !== "error") return;
    const text = msg.text();
    if (/\[vite\]|hmr|favicon|Failed to load resource/i.test(text)) return;
    page.problems.push(`console: ${text}`);
  });
  return page;
}

export async function signIn(page, account) {
  await page.goto(`${ADMIN}/login`);
  await page.waitForSelector("#email");
  await page.fill("#email", account.email);
  await page.fill("#password", account.password);
  await page.click("button[type=submit]");
  await page.waitForURL((url) => !url.pathname.startsWith("/login"), { timeout: 30000 });
  await settle(page);
}

/** The page has stopped moving: no request to the API open, data drawn. */
export async function settle(page, ms = 400) {
  await page
    .waitForFunction(() => (window.__e2eApi?.open ?? 0) === 0, null, { timeout: 30000 })
    .catch(() => {});
  await sleep(ms);
}

/**
 * Hold every answer of the API for `ms`. Done in the browser, by request
 * interception, so the API needs no switch for it. The live status stream is
 * left alone: it never ends, and holding it tells nothing about a page.
 */
export async function delayApi(page, ms) {
  await page.unroute(`${API}/**`).catch(() => {});
  if (ms <= 0) return;
  await page.route(`${API}/**`, async (route) => {
    if (/\/stream(\?|$)/.test(route.request().url())) return route.continue();
    await sleep(ms);
    await route.continue().catch(() => {});
  });
}
