// CLEAN-285, User Story 4: several agents at work at once, each row with its
// own state.
//
//   node specs/041-agent-turn-indicators/e2e/fleet-many.mjs
//
// `fleet.mjs` follows one agent whose chat is closed. This one leaves two
// agents working and opens a third, so the list has to show two different
// states side by side, then three: one working through steps, one writing,
// then one answered while the other still writes. Each row is asserted on
// its own and the list is photographed with all of them lit.
//
// The list only. The orbit map draws no turn state yet, so there is nothing
// of it to assert here.
import {
  AGENTS,
  WIDE,
  check,
  checkClean,
  close,
  control,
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
  switchTo,
  turnReady,
} from "./lib.mjs";

const A = AGENTS.A; // Front Desk
const B = AGENTS.B; // Back Office
const R = AGENTS.R; // the assistant, the one left open

const lamp = (page, agentId) =>
  page.evaluate((id) => {
    const el = document.querySelector(`[data-agent-id="${id}"] [data-rail-lamp]`);
    return el
      ? { form: el.getAttribute("data-form"), moves: el.hasAttribute("data-moves") }
      : null;
  }, agentId);

async function rowBecomes(page, agentId, kind, timeoutMs = 10_000) {
  const until = Date.now() + timeoutMs;
  let seen = null;
  while (Date.now() < until) {
    seen = (await rowTurn(page, agentId)).kind;
    if (seen === kind) return seen;
    await sleep(200);
  }
  return seen;
}

/** Send a scripted task to an agent and play its turn `frames` frames in. */
async function leaveWorking(page, agent, key, frames) {
  await switchTo(page, agent.id);
  await control("/drop", { agent: key });
  await send(page, `A long task for ${agent.name} #steps`);
  await turnReady(key);
  for (let i = 0; i < frames; i++) await nextFrame(key, 300);
}

await launch();
try {
  const page = await login("app", "owner", WIDE);
  await openChat(page, R.id);
  await setView(page, "list");

  // Front Desk stops on its first step; Back Office goes on until text arrives.
  await leaveWorking(page, A, "A", 2); // typing, step 1 active
  await leaveWorking(page, B, "B", 6); // typing, two steps, first piece of text
  await switchTo(page, R.id);
  // Both chats are closed for longer than the three seconds their sockets linger.
  await sleep(4500);

  // ── two agents at work, in two different states ───────────────────
  check("Front Desk is working through steps", await rowBecomes(page, A.id, "analysing"), "analysing");
  check("Back Office is writing, at the same time", await rowBecomes(page, B.id, "writing"), "writing");
  check("their lamps differ in form", [(await lamp(page, A.id))?.form, (await lamp(page, B.id))?.form], ["dotted", "solid"]);
  check("both breathe", [(await lamp(page, A.id))?.moves, (await lamp(page, B.id))?.moves], [true, true]);
  check("the open agent, with nothing going on, is not lit", await lamp(page, R.id), null);
  const lit = await page.locator("[data-rail-lamp]").count();
  check("two rows are lit and no more", lit, 2);
  await shot(page, "us4", "many-working", "Two agents at work at once: one on a step, one writing; the open one is not lit");

  // ── one answers while the other is still writing ──────────────────
  await control("/finish", { agent: "A" });
  check("Front Desk has answered: a new reply", await rowBecomes(page, A.id, "new_reply"), "new_reply");
  check("Back Office is still writing", (await rowTurn(page, B.id)).kind, "writing");
  check(
    "a reply stands still while work beside it breathes",
    [(await lamp(page, A.id))?.moves, (await lamp(page, B.id))?.moves],
    [false, true],
  );
  await shot(page, "us4", "many-mixed", "One has answered (steady mark), the other still writes");

  // ── one row changing does not disturb the other ───────────────────
  await control("/finish", { agent: "B" });
  check("Back Office has answered too", await rowBecomes(page, B.id, "new_reply"), "new_reply");
  check("Front Desk's mark is as it was", (await rowTurn(page, A.id)).kind, "new_reply");
  await shot(page, "us4", "many-answered", "Both answered while their chats were closed");

  // Opening one clears that one only.
  await switchTo(page, A.id);
  await sleep(1500);
  await switchTo(page, R.id);
  check("opening Front Desk clears its mark", await rowBecomes(page, A.id, null), null);
  check("and leaves Back Office's", (await rowTurn(page, B.id)).kind, "new_reply");
  await switchTo(page, B.id);
  await sleep(1500);

  checkClean("several agents", page);
} finally {
  await close();
}
process.exit(summary() ? 1 : 0);
