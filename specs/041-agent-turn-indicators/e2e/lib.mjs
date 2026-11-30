// CLEAN-285 browser checks: shared plumbing.
//
// Everything here drives the LOCAL stack: the API of this branch on a scratch
// database, both consoles, and agent runtimes with the model taken out. The
// stack, its seed and the runtimes are the ones of
// specs/035-tool-reconnect-chat-queue/evidence (its README says how to start
// them); this file adds the browser and the pictures.
//
//   PLAYWRIGHT_CORE  a directory that has `playwright-core` installed
//   CHROME           a Chromium binary (default: the installed Chrome)
//   E2E_OUT          where screenshots go (default: <tmp>/ranch-041-e2e)
//
// Screenshots never go into the repository. Every script asserts what its
// pictures are meant to show, so a picture is never the only proof. Nothing
// secret is read or printed: the accounts are the seed's throwaway ones.
import { createRequire } from "node:module";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import {
  ADMIN,
  APP,
  api,
  check,
  control,
  prisma,
  sleep,
  summary,
} from "../../035-tool-reconnect-chat-queue/evidence/lib.mjs";
import {
  ACCOUNTS,
  AGENTS,
  PASSWORD,
  login as apiLogin,
  seed,
  setStatus,
} from "../../035-tool-reconnect-chat-queue/evidence/seed.mjs";

export {
  ACCOUNTS,
  ADMIN,
  AGENTS,
  APP,
  PASSWORD,
  api,
  apiLogin,
  check,
  control,
  prisma,
  seed,
  setStatus,
  sleep,
  summary,
};

const { chromium } = createRequire(
  path.join(process.env.PLAYWRIGHT_CORE ?? process.cwd(), "package.json"),
)("playwright-core");

const DEFAULT_CHROME =
  process.platform === "win32"
    ? "C:/Program Files/Google/Chrome/Application/chrome.exe"
    : process.platform === "darwin"
      ? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
      : "/usr/bin/google-chrome";

export const OUT = path.resolve(
  process.env.E2E_OUT ?? path.join(tmpdir(), "ranch-041-e2e"),
);
export const SHOTS = path.join(OUT, "shots");
mkdirSync(SHOTS, { recursive: true });

export const WIDE = { width: 1440, height: 900 };
export const PHONE = { width: 390, height: 844 };
const BASES = { admin: ADMIN, app: APP };

/** `--name value` -> value, `--flag` -> true, missing -> def. */
export function arg(name, def = undefined) {
  const i = process.argv.indexOf(`--${name}`);
  if (i === -1) return def;
  const next = process.argv[i + 1];
  if (next === undefined || next.startsWith("--")) return true;
  return next;
}

let browser;
const contexts = [];

export async function launch() {
  browser = await chromium.launch({
    executablePath: process.env.CHROME || DEFAULT_CHROME,
  });
  return browser;
}

export async function close() {
  for (const ctx of contexts) await ctx.close().catch(() => {});
  await browser?.close();
}

/**
 * A browser of its own: its storage is shared by the pages opened in it and
 * by nobody else, like one person's browser.
 */
export async function newBrowserContext(viewport = WIDE) {
  const ctx = await browser.newContext({ viewport });
  contexts.push(ctx);
  return ctx;
}

/** What went wrong on a page while a script watched it. */
function watch(page) {
  page.problems = [];
  page.on("pageerror", (err) => page.problems.push(`pageerror: ${err.message}`));
  page.on("console", (msg) => {
    if (msg.type() !== "error") return;
    const text = msg.text();
    // The dev server's own noise, not the page's.
    if (/\[vite\]|hmr|favicon|Failed to load resource/i.test(text)) return;
    page.problems.push(`console: ${text}`);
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

/** Sign in on a page of `consoleName` ('app' | 'admin') as `role` ('owner' | 'user'). */
export async function signIn(page, consoleName, role) {
  const account = ACCOUNTS[role];
  await page.goto(`${BASES[consoleName]}/login`);
  const prefix = consoleName === "admin" ? "#" : "#auth-";
  await page.fill(`${prefix}email`, account.email);
  await page.fill(`${prefix}password`, PASSWORD);
  await page.click("button[type=submit]");
  await page.waitForURL((u) => !u.pathname.includes("login"), {
    timeout: 30_000,
  });
  page.base = BASES[consoleName];
  page.consoleName = consoleName;
}

/** A signed-in page in a browser of its own. */
export async function login(consoleName, role, viewport = WIDE) {
  const ctx = await newBrowserContext(viewport);
  const page = await ctx.newPage();
  watch(page);
  await signIn(page, consoleName, role);
  return page;
}

/**
 * Sign out the way the console does, through its own auth store, and wait
 * for the sign-in page. The header's menu differs between the consoles and
 * between widths; the store's `logout` is what every one of them calls.
 */
export async function signOut(page) {
  await page.evaluate(async () => {
    const app = document.querySelector("#__nuxt")?.__vue_app__;
    const pinia = app?.config?.globalProperties?.$pinia;
    const auth = pinia?._s?.get("auth");
    if (!auth) throw new Error("no auth store on this page");
    await auth.logout();
  });
  await page.goto(`${page.base}/login`);
}

export const composer = (page) => page.locator("textarea").last();

/** Open an agent's chat by its address: a full page load. */
export async function openChat(page, agentId) {
  await page.goto(`${page.base}/agents/${agentId}`);
  await composer(page).waitFor({ timeout: 30_000 });
  await sleep(1200); // the socket and the first status frame
}

/**
 * Open an agent's chat the way a person does, from the list or the map,
 * without loading the page again.
 */
export async function switchTo(page, agentId) {
  const target =
    page.consoleName === "admin"
      ? page.locator(`a[href$="/agents/${agentId}"]`).first()
      : page.locator(`[data-agent-id="${agentId}"]`).first();
  await target.click();
  await page.waitForURL((u) => u.pathname.includes(agentId), {
    timeout: 15_000,
  });
  await composer(page).waitFor({ timeout: 30_000 });
  await sleep(600);
}

/** Type into the message box without sending. */
export async function type(page, text) {
  const box = composer(page);
  await box.click();
  await box.fill("");
  await box.pressSequentially(text, { delay: 5 });
}

export const boxText = (page) => composer(page).inputValue();

const shotsFile = path.join(OUT, "shots.json");
function readShots() {
  try {
    return JSON.parse(readFileSync(shotsFile, "utf8"));
  } catch {
    return [];
  }
}

/** Save `<story>-<state>-<width>.png` and note it for the contact sheet. */
export async function shot(page, story, state, note = "") {
  await sleep(350);
  const width = page.viewportSize()?.width ?? 0;
  const file = `${story}-${state}-${width}.png`;
  await page.screenshot({ path: path.join(SHOTS, file) });
  const all = readShots().filter((entry) => entry.file !== file);
  all.push({ story, state, width, file, note, console: page.consoleName });
  writeFileSync(shotsFile, JSON.stringify(all, null, 2));
  console.log(`shot  ${file}`);
}

/** The pages' own errors are failures too. */
export function checkClean(name, page) {
  return check(`${name}: no page errors`, page.problems, []);
}
