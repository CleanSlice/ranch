// CLEAN-285, User Story 8: the browser tab tells that the agent is done.
//
//   node specs/041-agent-turn-indicators/e2e/tab.mjs
//
// With the console's tab in the background, its title says that the agent
// replied, waits for the person, or did not finish; with the tab in front
// nothing changes; and the plain title returns when the person comes back.
// A tab title cannot be photographed from inside the page, so the titles
// seen are written to `titles.json` beside the pictures, and the page is
// photographed after the return.
//
// "In the background" is made by overriding `document.hidden` in the page:
// a headless browser has no tab strip to switch in. The console reads the
// same property and listens to the same `visibilitychange` event.
import { writeFileSync } from "node:fs";
import path from "node:path";
import {
  AGENTS,
  OUT,
  WIDE,
  check,
  checkClean,
  close,
  control,
  launch,
  login,
  nextFrame,
  openChat,
  send,
  shot,
  sleep,
  summary,
  turnReady,
} from "./lib.mjs";

const A = AGENTS.A;
const R = AGENTS.R;
const seen = [];

const setHidden = (page, hidden) =>
  page.evaluate((value) => {
    Object.defineProperty(document, "hidden", { configurable: true, get: () => value });
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      get: () => (value ? "hidden" : "visible"),
    });
    document.dispatchEvent(new Event("visibilitychange"));
  }, hidden);

const title = (page) => page.title();

async function note(page, when) {
  const text = await title(page);
  seen.push({ when, title: text });
  return text;
}

await launch();
try {
  const page = await login("app", "owner", WIDE);
  await openChat(page, A.id);
  await control("/drop", { agent: "A" });
  const plain = await note(page, "at rest");

  // ── in front: nothing changes ─────────────────────────────────────
  await send(page, "Move Ivanov's booking #steps");
  await turnReady("A");
  await control("/finish", { agent: "A" });
  await sleep(1500);
  check("tab in front: a finished turn does not touch the title", await note(page, "in front, turn done"), plain);

  // ── in the background: the agent replied ──────────────────────────
  await send(page, "And once more #steps");
  await turnReady("A");
  await setHidden(page, true);
  await nextFrame("A"); // typing
  await nextFrame("A"); // a step
  check("tab hidden: a turn in progress does not touch the title", await note(page, "hidden, working"), plain);
  await control("/finish", { agent: "A" });
  await sleep(1500);
  const replied = await note(page, "hidden, replied");
  check("tab hidden: the title says the agent replied", replied !== plain && replied.includes("Front Desk"), true);
  check("and marks it with a shape, not only words", replied.startsWith("●"), true);

  await setHidden(page, false);
  await sleep(300);
  check("back in front: the plain title returns", await note(page, "returned"), plain);
  await shot(page, "us8", "returned", "Back on the tab: the title is plain again (titles.json has what it said)");

  // ── in the background: the agent waits for the person ─────────────
  await openChat(page, R.id);
  await control("/drop", { agent: "R" });
  const plainR = await title(page);
  await send(page, "Add the opening hours to Front Desk's notes #proposal");
  await turnReady("R");
  await setHidden(page, true);
  await control("/finish", { agent: "R" });
  await page.locator("[data-chat-alert]").waitFor({ timeout: 20_000 });
  await sleep(800);
  const waits = await note(page, "hidden, waits for a decision");
  check("tab hidden: the title says the agent waits for the person", waits.startsWith("◆") && waits.includes("Rancher"), true);
  await setHidden(page, false);
  await sleep(300);
  check("back in front: plain again", await title(page), plainR);
  await page.locator("[data-alert-decline]").click();
  await sleep(800);

  writeFileSync(path.join(OUT, "titles.json"), JSON.stringify(seen, null, 2));
  console.log(`titles ${path.join(OUT, "titles.json")}`);
  checkClean("tab", page);
} finally {
  await close();
}
process.exit(summary() ? 1 : 0);
