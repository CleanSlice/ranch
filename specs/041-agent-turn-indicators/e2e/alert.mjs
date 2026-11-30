// CLEAN-285, User Story 2: a lost message or a request for a decision cannot
// be missed.
//
//   node specs/041-agent-turn-indicators/e2e/alert.mjs [--widths 390,1440] [--skip-slow] [--only slow]
//
// Asserts the block above the message box in its cases and takes a picture
// of each: a change the assistant holds for confirmation (confirmed, then
// declined), a message that never arrived, and a turn that was not finished.
// The last one waits out the console's real 75 seconds; `--skip-slow` leaves
// it out. On the way it also sees the turn go quiet at 30 seconds.
//
// One case is not driven here: a viewer who may NOT decide. The seed has no
// account that reaches the assistant without managing every agent; that side
// of the rule is proven by `utils/alert.test.ts` and `utils/turnPhase.test.ts`.
import {
  AGENTS,
  PHONE,
  WIDE,
  arg,
  boxText,
  check,
  checkClean,
  close,
  composer,
  control,
  headerTurn,
  launch,
  login,
  nextFrame,
  openChat,
  send,
  shot,
  sleep,
  summary,
  turnReady,
  type,
} from "./lib.mjs";

const A = AGENTS.A;
const R = AGENTS.R;
const widths = String(arg("widths", "1440,390"))
  .split(",")
  .map((w) => Number(w.trim()));
const skipSlow = arg("skip-slow", false) === true;
/** `--only slow`: the 75-second case alone. */
const only = arg("only");

const block = (page) => page.locator("[data-chat-alert]");

/** What the block above the message box is, as a plain object. */
function blockOf(page) {
  return page.evaluate(() => {
    const el = document.querySelector("[data-chat-alert]");
    if (!el) return null;
    const box = el.getBoundingClientRect();
    const input = document.querySelector("form textarea")?.getBoundingClientRect();
    return {
      kind: el.getAttribute("data-chat-alert"),
      canDecide: el.getAttribute("data-can-decide"),
      text: el.querySelector("[data-alert-text]")?.textContent?.replace(/\s+/g, " ").trim() ?? "",
      confirm: Boolean(el.querySelector("[data-alert-confirm]")),
      decline: Boolean(el.querySelector("[data-alert-decline]")),
      retry: Boolean(el.querySelector("[data-alert-retry]")),
      inView: box.top >= 0 && box.bottom <= window.innerHeight,
      aboveInput: input ? box.bottom <= input.top + 1 : false,
      refusal: el.querySelector("[data-alert-refusal]")?.textContent?.trim() ?? null,
    };
  });
}

/** Scroll every scrolling area of the page to its top: the feed, mostly. */
const scrollFeedUp = (page) =>
  page.evaluate(() => {
    for (const el of document.querySelectorAll("*")) {
      if (el.scrollHeight > el.clientHeight + 4) el.scrollTop = 0;
    }
  });

/** The assistant holds a change to Front Desk's files; play the turn to its end. */
async function askForChange(page) {
  await send(page, "Add the opening hours to Front Desk's notes #proposal");
  await turnReady("R");
  await control("/finish", { agent: "R" });
  await block(page).waitFor({ timeout: 20_000 });
  await sleep(600);
}

async function request(viewport, label) {
  const page = await login("app", "owner", viewport);
  await openChat(page, R.id);
  await control("/drop", { agent: "R" });

  // ── confirm ───────────────────────────────────────────────────────
  await askForChange(page);
  const tool = await control("/last-tool?agent=R");
  check(`${label}: the tool held the change instead of writing it`, /pending|proposal/i.test(JSON.stringify(tool.result)), true);

  let b = await blockOf(page);
  check(`${label}: a request is shown above the message box`, b?.kind, "request");
  check(`${label}: with Confirm and Decline for a viewer who may decide`, [b?.canDecide, b?.confirm, b?.decline], ["true", true, true]);
  check(`${label}: it says what is asked`, (b?.text ?? "").length > 10, true);
  check(`${label}: it stands above the message box`, b?.aboveInput, true);
  check(`${label}: the message box says whose move it is`, await page.locator("[data-your-move]").count(), 1);

  const h = await headerTurn(page);
  check(`${label}: the header says the agent waits for a decision`, h.kind, "needs_you");
  check(`${label}: and nothing there moves`, await page.locator(".agent-sheet [data-turn-ring][data-moves]").count(), 0);

  await scrollFeedUp(page);
  await sleep(300);
  b = await blockOf(page);
  check(`${label}: scrolled to the top of the feed, the block is still in view`, b?.inView, true);

  await type(page, "Still typing while it waits");
  check(`${label}: the block does not lock the message box`, await boxText(page), "Still typing while it waits");
  await shot(page, "us2", "request", "The assistant holds a change: Confirm or Decline, above the message box");

  await page.locator("[data-alert-confirm]").click();
  await block(page).waitFor({ state: "detached", timeout: 15_000 });
  await sleep(500);
  check(`${label}: confirmed, the block is gone`, await block(page).count(), 0);
  check(`${label}: and the message box is no longer marked`, await page.locator("[data-your-move]").count(), 0);
  check(`${label}: what was being typed is still there`, await boxText(page), "Still typing while it waits");
  await shot(page, "us2", "request-confirmed", "Confirmed: the block is gone, the card in the feed records it");
  await composer(page).fill("");

  // ── decline ───────────────────────────────────────────────────────
  if (viewport === WIDE) {
    await askForChange(page);
    await page.locator("[data-alert-decline]").click();
    await block(page).waitFor({ state: "detached", timeout: 15_000 });
    check(`${label}: declined, the block is gone`, await block(page).count(), 0);
  }

  checkClean(label, page);
}

async function lostMessage(label) {
  const page = await login("app", "owner", WIDE);
  await openChat(page, A.id);
  await control("/drop", { agent: "A" });

  await page.context().setOffline(true);
  await sleep(1500);
  await send(page, "Is anybody there?");
  await block(page).waitFor({ timeout: 45_000 });
  let b = await blockOf(page);
  check(`${label}: a message that never arrived is said above the message box`, b?.kind, "not_delivered");
  check(`${label}: with Retry`, b?.retry, true);
  check(`${label}: the header says it was not delivered`, (await headerTurn(page)).kind, "not_delivered");
  await shot(page, "us2", "not-delivered", "The message did not reach the agent: Retry, no retyping");

  await page.context().setOffline(false);
  // The chat reconnects by itself; Retry sends the same message again.
  await page.waitForFunction(
    () => !document.querySelector('[role="status"] .animate-spin'),
    null,
    { timeout: 30_000 },
  ).catch(() => {});
  await sleep(4000);
  await page.locator("[data-alert-retry]").click();
  await block(page).waitFor({ state: "detached", timeout: 30_000 });
  await sleep(1500);
  const received = (await control("/received?agent=A")).received.map((m) => m.text);
  check(`${label}: Retry delivered the same text, nothing retyped`, received.includes("Is anybody there?"), true);
  // The page was offline on purpose: its failed requests are the scene.
  page.problems.length = 0;
}

async function unfinishedTurn(label) {
  const page = await login("app", "owner", WIDE);
  await openChat(page, A.id);
  await control("/drop", { agent: "A" });

  await send(page, "Run the long report #never");
  await turnReady("A");
  await nextFrame("A"); // typing
  await nextFrame("A"); // a step that never finishes
  check(`${label}: the turn is on a step`, (await headerTurn(page)).phase, "step");

  // Nothing more arrives. At 30 s the console calls it quiet.
  await sleep(32_000);
  let h = await headerTurn(page);
  check(`${label}: after 30 s of silence the header says quiet`, h.phase, "quiet");
  check(`${label}: with the length of the silence`, h.clock !== null, true);
  await shot(page, "us7", "quiet", "30 seconds without a word: the header says quiet, the ring stops breathing");

  // At 75 s it gives the turn up.
  await block(page).waitFor({ timeout: 60_000 });
  const b = await blockOf(page);
  check(`${label}: at 75 s the turn is called unfinished, above the message box`, b?.kind, "unfinished");
  check(`${label}: the block says for how long the agent was silent`, /\d/.test(b?.text ?? ""), true);
  h = await headerTurn(page);
  check(`${label}: the header shows the failure, standing still`, h.kind, "unfinished");
  check(`${label}: nothing in the header moves`, await page.locator(".agent-sheet [data-turn-ring][data-moves]").count(), 0);
  await shot(page, "us2", "unfinished", "The turn was not finished: said once, with Retry");

  await control("/drop", { agent: "A" });
  await control("/forget", { agent: "A" });
  await page.locator("[data-alert-retry]").click();
  await block(page).waitFor({ state: "detached", timeout: 15_000 });
  await turnReady("A");
  const received = (await control("/received?agent=A")).received.map((m) => m.text);
  check(`${label}: Retry sent the same message again`, received, ["Run the long report #never"]);
  await control("/drop", { agent: "A" });
  checkClean(label, page);
}

await launch();
try {
  if (only === "slow") {
    await unfinishedTurn("unfinished turn 1440");
  } else {
    for (const width of widths) {
      const phone = width < 700;
      await request(phone ? PHONE : WIDE, `request ${phone ? 390 : 1440}`);
    }
    if (widths.includes(1440)) {
      await lostMessage("lost message 1440");
      if (!skipSlow) await unfinishedTurn("unfinished turn 1440");
    }
  }
} finally {
  await close();
}
process.exit(summary() ? 1 : 0);
