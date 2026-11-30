// CLEAN-285, User Story 1: see what the open agent is doing with my message.
//
//   node specs/041-agent-turn-indicators/e2e/turn.mjs [--widths 390,1440]
//
// Sends a message whose turn the scripted runtime plays one frame at a time
// (scriptedRuntime.mjs), and at every frame asserts what the agent header
// says, what the ring around the tile shows and what the agent's row says;
// then takes a picture of it. One whole turn is also played unattended and
// photographed as a strip of frames.
import {
  AGENTS,
  PHONE,
  WIDE,
  arg,
  check,
  checkClean,
  clockSeconds,
  close,
  control,
  filmstrip,
  headerTurn,
  launch,
  login,
  nextFrame,
  openChat,
  rowTurn,
  send,
  setView,
  shot,
  sleep,
  summary,
  turnReady,
} from "./lib.mjs";

const A = AGENTS.A;
const widths = String(arg("widths", "1440,390"))
  .split(",")
  .map((w) => Number(w.trim()));

async function walk(viewport, label, withList) {
  const page = await login("app", "owner", viewport);
  await openChat(page, A.id);
  if (withList) await setView(page, "list");
  await control("/drop", { agent: "A" });

  // ── at rest ───────────────────────────────────────────────────────
  let h = await headerTurn(page);
  check(`${label}: at rest there is no status line`, h.phase, null);
  check(`${label}: at rest there is no ring`, h.ring, null);
  if (withList) {
    check(`${label}: at rest the row shows no turn`, (await rowTurn(page, A.id)).kind, null);
    const pings = await page.locator(`[data-agent-id="${A.id}"] .animate-ping`).count();
    check(`${label}: a running agent's row does not pulse`, pings, 0);
  }
  await shot(page, "us1", "idle", "At rest: the agent's usual line, no ring");

  // ── sent, and the agent has said nothing yet ──────────────────────
  await send(page, "Move Ivanov's booking to tomorrow, 10:30 #steps");
  await turnReady("A");
  await sleep(600);
  h = await headerTurn(page);
  check(`${label}: delivered, nothing back yet: waiting`, h.phase, "waiting");
  check(`${label}: waiting has a dashed ring`, h.ring, "dashed");
  check(`${label}: waiting shows the time since the send`, clockSeconds(h.clock) !== null, true);
  await shot(page, "us1", "waiting", "Delivered; the agent has not answered yet");

  // ── the agent took the turn ───────────────────────────────────────
  await nextFrame("A"); // typing
  h = await headerTurn(page);
  check(`${label}: after "typing" it is still waiting`, h.phase, "waiting");

  // ── the first step ────────────────────────────────────────────────
  await nextFrame("A"); // s1 active
  h = await headerTurn(page);
  check(`${label}: a step: the phase`, h.phase, "step");
  check(`${label}: a step: the agent's own words, as sent`, h.step, "Searching the knowledge base");
  check(`${label}: a step: a dotted ring`, h.ring, "dotted");
  check(`${label}: a step: one mark, for the step in progress`, h.marks, 1);
  if (withList) {
    const row = await rowTurn(page, A.id);
    check(`${label}: the row names the same kind as the header`, row.kind, h.kind);
    check(`${label}: the row says it in a word`, Boolean(row.word), true);
  }
  await shot(page, "us1", "step-1", "First step: its text as the agent sent it");
  const clockAtStep1 = clockSeconds(h.clock);

  // ── the next step replaces it ─────────────────────────────────────
  await nextFrame("A"); // s1 done
  await nextFrame("A"); // s2 active
  h = await headerTurn(page);
  check(`${label}: the next step replaces the one before`, h.step, "Reading documents");
  check(`${label}: two marks: one finished, one in progress`, h.marks, 2);
  check(
    `${label}: the clock went on from the send, it did not restart`,
    (clockSeconds(h.clock) ?? -1) >= (clockAtStep1 ?? 0),
    true,
  );
  await shot(page, "us1", "step-2", "Second step replaces the first; the ring counts");

  // ── writing ───────────────────────────────────────────────────────
  await nextFrame("A"); // s2 done
  await nextFrame("A"); // stream 1
  h = await headerTurn(page);
  check(`${label}: text arrives: writing`, h.phase, "writing");
  check(`${label}: writing: a solid ring`, h.ring, "solid");
  check(`${label}: writing keeps the two finished steps on the ring`, h.marks, 2);
  if (withList) {
    check(`${label}: the row says writing too`, (await rowTurn(page, A.id)).kind, "writing");
  }
  await shot(page, "us1", "writing", "The answer is being written");

  // ── done: the receipt ─────────────────────────────────────────────
  await control("/finish", { agent: "A" });
  await sleep(1200);
  h = await headerTurn(page);
  check(`${label}: the turn ended: done`, h.phase, "done");
  check(`${label}: the receipt counts the steps`, /2/.test(h.steps ?? ""), true);
  check(`${label}: the receipt has the turn's time`, clockSeconds(h.clock) !== null, true);
  const total = clockSeconds(h.clock);
  await sleep(2300);
  h = await headerTurn(page);
  check(`${label}: the receipt stays`, h.phase, "done");
  check(`${label}: and its clock has stopped`, clockSeconds(h.clock), total);
  await shot(page, "us1", "done", "Done: the number of steps and the time it took");

  checkClean(label, page);
  return page;
}

/** More steps than the ring has room for: a number takes the marks' place. */
async function manySteps(page, label) {
  await send(page, "Check all the records #many");
  await sleep(500);
  let turn = await turnReady("A");
  // typing, then thirteen steps of two frames each.
  for (let i = 0; i < 1 + 13 * 2 && turn.left > 0; i++) {
    await control("/next", { agent: "A" });
  }
  await sleep(1200);
  const h = await headerTurn(page);
  check(`${label}: thirteen steps: no marks`, h.marks, 0);
  check(`${label}: thirteen steps: the number instead`, h.count, "13");
  await shot(page, "us1", "many-steps", "More than twelve steps: a number instead of marks");
  await control("/finish", { agent: "A" });
  await sleep(1200);
  turn = await control("/turn?agent=A");
  check(`${label}: the long turn was played to its end`, turn.left, 0);
}

/** One whole turn, unattended, as a strip of frames. */
async function film(page) {
  await send(page, "And once more, from the top #steps");
  await turnReady("A");
  await control("/run", { agent: "A", delayMs: 700 });
  await filmstrip(page, "us1", "turn", { everyMs: 700, forMs: 7000 });
  await sleep(1500);
}

await launch();
try {
  for (const width of widths) {
    const phone = width < 700;
    const viewport = phone ? PHONE : WIDE;
    const label = `app ${viewport.width}`;
    // The list stands beside the chat on a wide screen only.
    const page = await walk(viewport, label, !phone);
    if (!phone) {
      await manySteps(page, label);
      await film(page);
      checkClean(`${label} (long turn, film)`, page);
    }
  }
} finally {
  await close();
}
process.exit(summary() ? 1 : 0);
