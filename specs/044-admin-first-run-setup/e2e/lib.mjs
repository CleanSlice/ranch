// RANCH-31 browser checks: shared plumbing.
//
// Everything here drives a LOCAL scratch stack: the API of this branch on an
// empty database and the admin console beside it (README.md says how to start
// them). The accounts are throwaway ones this file creates; the model key it
// stores is a made-up string. Nothing secret is read or printed.
//
//   E2E_API          the API                    (default http://localhost:3391)
//   E2E_ADMIN        the admin console          (default http://localhost:3191)
//   PLAYWRIGHT_CORE  a directory that has `playwright-core` installed
//   CHROME           a Chromium binary          (default: the installed Chrome)
//   E2E_OUT          where screenshots go       (default <tmp>/ranch-044-e2e)
//
// Screenshots never go into the repository. Every script asserts what its
// pictures are meant to show, so a picture is never the only proof.
import { createRequire } from "node:module";
import { mkdirSync, writeFileSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

export const API = process.env.E2E_API ?? "http://localhost:3391";
export const ADMIN = process.env.E2E_ADMIN ?? "http://localhost:3191";

export const OWNER = { name: "Olga Owner", email: "owner@e2e.test", password: "e2e-owner-pass-31" };
export const ADMIN_USER = { name: "Adam Admin", email: "admin@e2e.test", password: "e2e-admin-pass-31" };
/** Not a key of anything: the API stores it and nothing here ever calls a model. */
export const FAKE_MODEL_KEY = "e2e-not-a-real-key";

const { chromium } = createRequire(
  path.join(process.env.PLAYWRIGHT_CORE ?? process.cwd(), "package.json"),
)("playwright-core");

const DEFAULT_CHROME =
  process.platform === "win32"
    ? "C:/Program Files/Google/Chrome/Application/chrome.exe"
    : process.platform === "darwin"
      ? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
      : "/usr/bin/google-chrome";

export const OUT = path.resolve(process.env.E2E_OUT ?? path.join(tmpdir(), "ranch-044-e2e"));
export const SHOTS = path.join(OUT, "shots");
mkdirSync(SHOTS, { recursive: true });

export const WIDE = { width: 1440, height: 900 };
export const PHONE = { width: 390, height: 844 };
export const WIDTHS = [
  ["1440", WIDE],
  ["390", PHONE],
];

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// ── Results ────────────────────────────────────────────────────────────

const results = [];
export function check(name, ok, detail = "") {
  results.push({ name, ok: !!ok, detail });
  console.log(`${ok ? "  ok  " : "  FAIL"} ${name}${detail ? `  (${detail})` : ""}`);
  return !!ok;
}
export function summary() {
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
  for (const f of failed) console.log(`  FAILED: ${f.name}${f.detail ? `  (${f.detail})` : ""}`);
  return failed.length === 0;
}

// ── The API, as a person with a token ──────────────────────────────────

export async function api(pathname, { method = "GET", body, token } = {}) {
  const res = await fetch(`${API}${pathname}`, {
    method,
    headers: {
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

export async function login(account) {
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

/** An Admin account, made by the Owner. */
export async function ensureAdmin(ownerToken) {
  const users = await api("/users", { token: ownerToken });
  const list = Array.isArray(users.data) ? users.data : (users.data?.items ?? []);
  if (!list.some((u) => u.email === ADMIN_USER.email)) {
    const made = await api("/users", {
      method: "POST",
      token: ownerToken,
      body: { ...ADMIN_USER, role: "Admin" },
    });
    if (!made.ok) throw new Error(`create admin: ${made.status} ${JSON.stringify(made.raw)}`);
  }
}

const STORAGE = [
  ["s3_bucket", "ranch-agent-data"],
  ["s3_endpoint", "http://localhost:9000"],
  ["s3_endpoint_agent", "http://cleanslice-ranch-minio-1:9000"],
  ["aws_region", "us-east-1"],
  ["aws_access_key_id", "minioadmin"],
  ["aws_secret_access_key", "minioadmin"],
];

/**
 * The install as a newcomer finds it: an Owner and nothing else. Agents,
 * templates, model credentials and the storage settings are removed through
 * the API, as the Owner, in that order.
 */
export async function resetInstall(token) {
  const agents = await api("/agents", { token });
  for (const a of agents.data ?? []) await api(`/agents/${a.id}`, { method: "DELETE", token });
  // The admin agent is not in everybody's list; ask for it by its own route.
  const admin = await api("/agents/admin/current", { token });
  if (admin.ok && admin.data?.id) await api(`/agents/${admin.data.id}`, { method: "DELETE", token });
  const templates = await api("/templates", { token });
  for (const t of templates.data ?? []) await api(`/templates/${t.id}`, { method: "DELETE", token });
  const llms = await api("/llms", { token });
  for (const l of llms.data ?? []) await api(`/llms/${l.id}`, { method: "DELETE", token });
  for (const [name] of STORAGE) {
    await api(`/settings/integrations/${name}`, { method: "DELETE", token });
  }
  const status = await rancherStatus(token);
  if (status.hasLlm || status.hasS3 || status.template || status.hasAdmin) {
    throw new Error(`reset left something behind: ${JSON.stringify({
      hasLlm: status.hasLlm,
      hasS3: status.hasS3,
      template: !!status.template,
      hasAdmin: status.hasAdmin,
    })}`);
  }
}

export async function rancherStatus(token) {
  return (await api("/rancher/status", { token })).data;
}

export async function addModel(token, over = {}) {
  const res = await api("/llms", {
    method: "POST",
    token,
    body: {
      provider: "claude",
      model: "claude-sonnet-4-5",
      apiKey: FAKE_MODEL_KEY,
      supportsChat: true,
      supportsEmbedding: false,
      ...over,
    },
  });
  if (!res.ok) throw new Error(`add model: ${res.status} ${JSON.stringify(res.raw)}`);
  return res.data;
}

export async function setBundledStorage(token) {
  for (const [name, value] of STORAGE) {
    const res = await api(`/settings/integrations/${name}`, {
      method: "PUT",
      token,
      body: { value, valueType: "string" },
    });
    if (!res.ok) throw new Error(`set ${name}: ${res.status}`);
  }
}

// ── The browser ────────────────────────────────────────────────────────

let browser;
const contexts = [];

export async function launch() {
  browser = await chromium.launch({ executablePath: process.env.CHROME || DEFAULT_CHROME });
  return browser;
}

export async function close() {
  for (const ctx of contexts) await ctx.close().catch(() => {});
  await browser?.close();
}

/** A browser of its own, like one person's: its storage is nobody else's. */
export async function newPerson(viewport = WIDE, { dark = false } = {}) {
  const ctx = await browser.newContext({ viewport, colorScheme: dark ? "dark" : "light" });
  contexts.push(ctx);
  const page = await ctx.newPage();
  watch(page);
  return page;
}

/** What went wrong on a page while a script watched it. */
function watch(page) {
  page.problems = [];
  page.requests = [];
  page.on("pageerror", (err) => page.problems.push(`pageerror: ${err.message}`));
  page.on("console", (msg) => {
    if (msg.type() !== "error") return;
    const text = msg.text();
    // The dev server's own noise, and the browser's line for a refusal the
    // script provoked on purpose (those are asserted where they happen).
    if (/\[vite\]|hmr|favicon|Failed to load resource/i.test(text)) return;
    page.problems.push(`console: ${text}`);
  });
  page.on("request", (req) => {
    const url = req.url();
    if (url.startsWith(API)) page.requests.push({ method: req.method(), path: url.slice(API.length) });
  });
  page.on("requestfailed", (req) => {
    const url = req.url();
    const why = req.failure()?.errorText ?? "";
    // A navigation cancels the requests of the page it leaves.
    if (/ERR_ABORTED/.test(why)) return;
    if (/\/_nuxt\/|__vite|sentry/.test(url)) return;
    page.problems.push(`requestfailed: ${url} ${why}`);
  });
}

/** Nothing went wrong on the page since the last call. */
export function quiet(page, where) {
  const problems = page.problems.splice(0);
  return check(`${where}: no console error, no failed request`, problems.length === 0, problems.join(" | "));
}

export async function signIn(page, account, { at = "/login" } = {}) {
  if (at !== null) await page.goto(`${ADMIN}${at}`);
  await page.waitForSelector("#email");
  await page.fill("#email", account.email);
  await page.fill("#password", account.password);
  await page.click("button[type=submit]");
  await page.waitForURL((url) => !url.pathname.startsWith("/login"), { timeout: 30000 });
  await settle(page);
}

/** The page has stopped moving: no navigation pending, data drawn. */
export async function settle(page, ms = 600) {
  await page.waitForLoadState("networkidle", { timeout: 15000 }).catch(() => {});
  await sleep(ms);
}

const shots = [];
export async function shot(page, name, note = "") {
  const file = path.join(SHOTS, `${name}.png`);
  await page.screenshot({ path: file, fullPage: true });
  shots.push({ name, file: `shots/${name}.png`, note, width: page.viewportSize()?.width });
  return file;
}

/** One page with every picture and what it is meant to show. */
export function writeSheet(title) {
  const file = path.join(OUT, "shots.json");
  const before = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : [];
  const names = new Set(shots.map((s) => s.name));
  const all = [...before.filter((s) => !names.has(s.name)), ...shots];
  writeFileSync(file, JSON.stringify(all, null, 2));
  const cards = all
    .map(
      (s) =>
        `<figure><img src="${s.file}" style="max-width:${s.width === 390 ? 320 : 900}px;width:100%;border:1px solid #ccc"><figcaption><b>${s.name}</b><br>${s.note}</figcaption></figure>`,
    )
    .join("\n");
  writeFileSync(
    path.join(OUT, "index.html"),
    `<!doctype html><meta charset="utf-8"><title>${title}</title><body style="font:14px system-ui;margin:24px;display:grid;gap:32px">${cards}</body>`,
  );
  return path.join(OUT, "index.html");
}

/** The text a person can read inside an element, without what is hidden. */
export async function visibleText(page, selector) {
  return page.locator(selector).first().innerText();
}

export async function horizontalOverflow(page) {
  return page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
}
