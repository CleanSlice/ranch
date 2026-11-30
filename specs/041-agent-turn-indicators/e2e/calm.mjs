// CLEAN-285, User Story 7: motion can be paused, and every state is still
// readable without it.
//
//   node specs/041-agent-turn-indicators/e2e/calm.mjs
//
// Walks a turn with motion running and with it paused, and asserts that
// nothing animates when paused while every phase keeps its word and its
// form; that the switch starts paused when the system asks for less motion;
// that the states survive forced colours; and that a screen reader is told
// of a turn four times at most. Pictures of each go to E2E_OUT.
//
// The quiet state (30 s of silence) and the unfinished one (75 s) need real
// time; they are asserted and photographed by `alert.mjs --only slow`.
import {
  AGENTS,
  WIDE,
  check,
  checkClean,
  close,
  control,
  headerTurn,
  launch,
  login,
  newBrowserContext,
  nextFrame,
  openChat,
  send,
  setView,
  shot,
  signIn,
  sleep,
  summary,
  turnReady,
} from "./lib.mjs";

const A = AGENTS.A;

/** Animations running on the indicators right now: names, without duplicates. */
const running = (page) =>
  page.evaluate(() => {
    const names = new Set();
    for (const root of document.querySelectorAll(
      ".agent-sheet, [data-agent-id], [data-turn-ring]",
    )) {
      for (const a of root.getAnimations({ subtree: true })) {
        if (a.playState === "running") names.add(a.animationName ?? a.constructor.name);
      }
    }
    return [...names].sort();
  });

const motionOf = (page) =>
  page.evaluate(() => ({
    html: document.documentElement.dataset.motion ?? null,
    pressed: document.querySelector("[data-motion-switch]")?.getAttribute("aria-pressed") ?? null,
  }));

/** What the status region for screen readers has said, in order. */
async function recordSaid(page) {
  await page.evaluate(() => {
    window.__said = [];
    const region = document.querySelector("[data-turn-status]");
    if (!region) return;
    new MutationObserver(() => {
      const text = region.textContent.trim();
      if (text && window.__said[window.__said.length - 1] !== text) window.__said.push(text);
    }).observe(region, { childList: true, characterData: true, subtree: true });
  });
}

async function toStep(page) {
  await send(page, "Move Ivanov's booking #steps");
  await turnReady("A");
  await nextFrame("A"); // typing
  await nextFrame("A"); // step 1, active
}

async function motionAndAnnouncements() {
  const page = await login("app", "owner", WIDE);
  await openChat(page, A.id);
  await setView(page, "list");
  await control("/drop", { agent: "A" });

  check("the status region is in the page before anything happens", await page.locator("[data-turn-status]").count(), 1);
  await recordSaid(page);

  let m = await motionOf(page);
  check("motion runs by default", [m.html, m.pressed], ["on", "false"]);

  // ── with motion ───────────────────────────────────────────────────
  await toStep(page);
  // Scoped styles suffix the name of a keyframe, so it is matched by its start.
  check("a step in progress breathes", (await running(page)).some((n) => n.startsWith("turn-breathe")), true);
  await shot(page, "us7", "motion-on", "A step in progress: its mark on the ring breathes");

  // ── paused ────────────────────────────────────────────────────────
  await page.locator("[data-motion-switch]").click();
  await sleep(400);
  m = await motionOf(page);
  check("the switch pauses motion for the whole page", [m.html, m.pressed], ["off", "true"]);
  check("paused: nothing on the indicators animates", await running(page), []);
  let h = await headerTurn(page);
  check("paused: the phase is still told by its word", h.step, "Searching the knowledge base");
  check("paused: and by the ring's form", h.ring, "dotted");
  check("paused: the running clock gives way to the time the turn began", h.clock, null);
  check("paused: 'since HH:mm' stands in its place", await page.locator("[data-turn-since]").count(), 1);
  await shot(page, "us7", "paused-step", "Motion paused: the same step, by word and form alone");

  await nextFrame("A"); // step 1 done
  await nextFrame("A"); // step 2 active
  await nextFrame("A"); // step 2 done
  await nextFrame("A"); // stream
  h = await headerTurn(page);
  check("paused: writing has its own form", [h.phase, h.ring], ["writing", "solid"]);
  check("paused: still nothing animates", await running(page), []);
  await shot(page, "us7", "paused-writing", "Motion paused: writing");

  await control("/finish", { agent: "A" });
  await sleep(1200);
  h = await headerTurn(page);
  check("paused: the receipt keeps its time", [h.phase, h.clock !== null], ["done", true]);

  // ── the choice is remembered ──────────────────────────────────────
  await page.reload();
  await sleep(2500);
  m = await motionOf(page);
  check("the choice survives a reload", [m.html, m.pressed], ["off", "true"]);
  await page.locator("[data-motion-switch]").click();
  m = await motionOf(page);
  check("and the switch turns motion back on", [m.html, m.pressed], ["on", "false"]);

  // ── what a screen reader was told ─────────────────────────────────
  // Recorded before the reload: one whole turn.
  await recordSaid(page);
  await toStep(page);
  await control("/finish", { agent: "A" });
  await sleep(1500);
  const said = await page.evaluate(() => window.__said);
  check("a turn is announced twice: it started, it was answered", said.length, 2);
  check("the steps are not announced", said.some((s) => /Searching|Reading/.test(s)), false);

  checkClean("motion", page);
}

async function systemSetting() {
  // A fresh browser whose system asks for less motion.
  const ctx = await newBrowserContext(WIDE);
  const page = await ctx.newPage();
  page.problems = [];
  await page.emulateMedia({ reducedMotion: "reduce" });
  await signIn(page, "app", "owner");
  await openChat(page, A.id);
  const m = await motionOf(page);
  check("with the system asking for less motion, the switch starts paused", [m.html, m.pressed], ["off", "true"]);
  await control("/drop", { agent: "A" });
  await toStep(page);
  check("and nothing animates", await running(page), []);
  await control("/finish", { agent: "A" });
  await sleep(800);
}

async function forcedColours() {
  const ctx = await newBrowserContext(WIDE);
  const page = await ctx.newPage();
  page.problems = [];
  await page.emulateMedia({ forcedColors: "active" });
  await signIn(page, "app", "owner");
  await openChat(page, A.id);
  await control("/drop", { agent: "A" });
  await toStep(page);
  const ring = await page.evaluate(() => {
    const el = document.querySelector(".agent-sheet [data-turn-ring]");
    if (!el) return null;
    const style = getComputedStyle(el);
    return { style: style.borderTopStyle, width: parseFloat(style.borderTopWidth) };
  });
  check("forced colours: the ring is a real border and keeps its form", [ring?.style, (ring?.width ?? 0) > 0], ["dotted", true]);
  check("forced colours: the phase is still in words", (await headerTurn(page)).step, "Searching the knowledge base");
  await shot(page, "us7", "forced-colours", "Forced colours: the ring and its form remain");
  await control("/finish", { agent: "A" });
  await sleep(800);
}

await launch();
try {
  await motionAndAnnouncements();
  await systemSetting();
  await forcedColours();
} finally {
  await close();
}
process.exit(summary() ? 1 : 0);
