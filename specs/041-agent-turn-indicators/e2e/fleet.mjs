// CLEAN-285, User Story 4: the list shows which agents work and which have
// answered, for agents whose chat is closed; and the pencil beside an agent
// with an unsent draft.
//
//   node specs/041-agent-turn-indicators/e2e/fleet.mjs
//
// A long task is sent to one agent and another agent is opened. The first
// agent's row is then watched: working while its turn runs, "new reply" when
// it ends, the same after a reload and in a second browser of the same
// account, nothing once its chat has been opened. A second account sees
// nothing of it. Pictures of each state go to E2E_OUT.
//
// Not driven here: "waiting for your decision" and agent-to-agent exchanges
// for a closed chat; the feed does not report them yet.
import {
  ACCOUNTS,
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
  type,
} from "./lib.mjs";

const A = AGENTS.A;
const B = AGENTS.B;

const lamp = (page, agentId) =>
  page.evaluate((id) => {
    const el = document.querySelector(`[data-agent-id="${id}"] [data-rail-lamp]`);
    return el
      ? { form: el.getAttribute("data-form"), moves: el.hasAttribute("data-moves") }
      : null;
  }, agentId);

const pencil = (page, agentId) =>
  page.locator(`[data-agent-id="${agentId}"] [data-draft-mark]`).count();

/** Wait until the row of an agent shows this kind (or none, with null). */
async function rowBecomes(page, agentId, kind, timeoutMs = 8000) {
  const until = Date.now() + timeoutMs;
  let seen = null;
  while (Date.now() < until) {
    seen = (await rowTurn(page, agentId)).kind;
    if (seen === kind) return seen;
    await sleep(200);
  }
  return seen;
}

await launch();
try {
  const page = await login("app", "owner", WIDE);
  await openChat(page, A.id);
  await setView(page, "list");
  await control("/drop", { agent: "A" });

  // ── at rest: nothing is lit ───────────────────────────────────────
  await openChat(page, B.id);
  await sleep(1500);
  check("at rest the other agent's row shows no turn", (await rowTurn(page, A.id)).kind, null);
  check("and has no lamp", await lamp(page, A.id), null);
  check("and does not pulse", await page.locator(`[data-agent-id="${A.id}"] .animate-ping`).count(), 0);
  await shot(page, "us4", "idle", "Nothing to report: no row is lit");

  // ── a task is left running, another agent is opened ───────────────
  await switchTo(page, A.id);
  await send(page, "Move Ivanov's booking #steps");
  await turnReady("A");
  await nextFrame("A"); // typing
  await nextFrame("A"); // a step
  await type(page, "A thought for later");
  await sleep(500);
  await switchTo(page, B.id);
  // The chat's own socket closes three seconds after it is left; from then
  // on only the feed can say what Front Desk is doing.
  await sleep(4500);

  const started = Date.now();
  const working = await rowBecomes(page, A.id, "analysing");
  check("the closed agent's row says it is working", working, "analysing");
  check("within five seconds", Date.now() - started < 5000, true);
  check("its lamp breathes, in the form of work", await lamp(page, A.id), { form: "dotted", moves: true });
  check("the pencil marks the draft left in its box", await pencil(page, A.id), 1);
  check("the open agent has no pencil", await pencil(page, B.id), 0);
  await shot(page, "us4", "working", "Front Desk works on a task while Back Office is open; the pencil marks a draft");

  await nextFrame("A"); // step done
  await nextFrame("A"); // step 2
  await nextFrame("A"); // step 2 done
  await nextFrame("A"); // text arrives
  check("when text arrives the row says writing", await rowBecomes(page, A.id, "writing"), "writing");
  check("with the solid form", (await lamp(page, A.id))?.form, "solid");
  await shot(page, "us4", "writing", "The closed agent is writing its answer");

  // ── it answers while nobody is looking ────────────────────────────
  await control("/finish", { agent: "A" });
  check("when it ends the row says there is a new reply", await rowBecomes(page, A.id, "new_reply"), "new_reply");
  check("with a steady mark, not a breathing one", await lamp(page, A.id), { form: "dot", moves: false });
  await shot(page, "us4", "new-reply", "It answered while its chat was closed: a steady mark");

  // ── the mark is the server's: a reload and a second browser agree ─
  await page.reload();
  await sleep(3500);
  check("after a reload the mark is still there", await rowBecomes(page, A.id, "new_reply"), "new_reply");

  const second = await login("app", "owner", WIDE);
  await openChat(second, B.id);
  await setView(second, "list");
  check("a second browser of the same account shows the same mark", await rowBecomes(second, A.id, "new_reply"), "new_reply");

  // ── another person learns nothing ─────────────────────────────────
  const other = await login("app", "user", WIDE);
  await openChat(other, A.id);
  await setView(other, "list");
  await sleep(2500);
  check(
    `${ACCOUNTS.user.email} sees nothing of the owner's conversation`,
    (await rowTurn(other, A.id)).kind,
    null,
  );

  // ── opening the chat is seeing the reply ──────────────────────────
  await switchTo(page, A.id);
  await sleep(1500);
  await switchTo(page, B.id);
  check("once its chat was opened the mark is gone", await rowBecomes(page, A.id, null), null);
  check("in the second browser too, told by the feed", await rowBecomes(second, A.id, null), null);
  await shot(page, "us4", "seen", "Opened and read: the mark is gone");

  // ── the feed goes away ────────────────────────────────────────────
  await switchTo(page, A.id);
  await send(page, "And once more #steps");
  await turnReady("A");
  await nextFrame("A");
  await nextFrame("A");
  await switchTo(page, B.id);
  await sleep(4500);
  check("a second task is shown as working", await rowBecomes(page, A.id, "analysing"), "analysing");
  // A dropped network is noticed when the socket's heartbeat fails, which
  // can take half a minute; ten seconds after that the row lets go.
  await page.context().setOffline(true);
  check("with the feed gone for ten seconds, the row stops claiming work", await rowBecomes(page, A.id, null, 60_000), null);
  await page.context().setOffline(false);
  check("when the feed is back, so is the truth", await rowBecomes(page, A.id, "analysing", 20_000), "analysing");
  await control("/finish", { agent: "A" });
  await sleep(1500);

  // The pages were taken offline on purpose.
  page.problems.length = 0;
  checkClean("second browser", second);
  checkClean("other account", other);
} finally {
  await close();
}
process.exit(summary() ? 1 : 0);
