// CLEAN-285, User Story 5: the orbit map shows the fleet at work.
//
//   node specs/041-agent-turn-indicators/e2e/orbit.mjs
//
// Two agents are left working and a third is opened, as in `fleet-many.mjs`,
// but the fleet is shown as the map: each node has to carry its own agent's
// state as a ring, an idle map must be as still as it always was, and a node
// that has something for the person must stay visible when a search dims
// the rest. Pictures of the map in each state go to E2E_OUT.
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

/** The ring on an agent's node: its kind, form and whether it breathes. */
const ring = (page, agentId) =>
  page.evaluate((id) => {
    const node = document.querySelector(`[data-orbit-node][data-agent-id="${id}"]`);
    const host = node?.querySelector("[data-orbit-ring]");
    const el = host?.querySelector("[data-turn-ring]");
    if (!host || !el) return null;
    const moving = el.getAnimations({ subtree: true }).some((a) => a.playState === "running");
    return { kind: host.getAttribute("data-orbit-ring"), form: el.getAttribute("data-form"), moving };
  }, agentId);

async function ringBecomes(page, agentId, kind, timeoutMs = 10_000) {
  const until = Date.now() + timeoutMs;
  let seen = null;
  while (Date.now() < until) {
    seen = (await ring(page, agentId))?.kind ?? null;
    if (seen === kind) return seen;
    await sleep(200);
  }
  return seen;
}

const opacity = (page, agentId) =>
  page.evaluate((id) => {
    const node = document.querySelector(`[data-orbit-node][data-agent-id="${id}"]`);
    return node ? Number(getComputedStyle(node).opacity) : null;
  }, agentId);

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
  await setView(page, "orbit");

  // ── an idle map ───────────────────────────────────────────────────
  await sleep(1500);
  check("an idle map has no ring on any node", await page.locator("[data-orbit-ring]").count(), 0);
  await shot(page, "us5", "idle", "Nothing going on: the map is as it always was");

  // ── two agents at work ────────────────────────────────────────────
  await leaveWorking(page, A, "A", 2); // on its first step
  await leaveWorking(page, B, "B", 6); // text is arriving
  await switchTo(page, R.id);
  await sleep(4500);

  check("Front Desk's node says it is working through steps", await ringBecomes(page, A.id, "analysing"), "analysing");
  check("Back Office's node says it is writing", await ringBecomes(page, B.id, "writing"), "writing");
  const a = await ring(page, A.id);
  const b = await ring(page, B.id);
  check("the two rings differ in form, not only in colour", [a?.form, b?.form], ["dotted", "solid"]);
  check("both breathe", [a?.moving, b?.moving], [true, true]);
  check("the open agent's node, with nothing going on, has no ring", await ring(page, R.id), null);
  await shot(page, "us5", "working", "Two agents at work on the map: a dotted ring for steps, a solid one for writing");

  // ── one has answered, the other still writes ──────────────────────
  await control("/finish", { agent: "A" });
  check("Front Desk has answered: its node carries a new reply", await ringBecomes(page, A.id, "new_reply"), "new_reply");
  const answered = await ring(page, A.id);
  check("a reply stands still", answered?.moving, false);
  check("and differs from the writing ring in form", [answered?.form, (await ring(page, B.id))?.form], ["dot", "solid"]);
  check("Back Office's ring still breathes beside it", (await ring(page, B.id))?.moving, true);
  await shot(page, "us5", "mixed", "One has answered (a steady mark), the other still writes");

  // ── a search dims what it does not match, but not what waits for the person ─
  await page.locator("[data-agent-search]").fill("Rancher");
  await sleep(600);
  check("a node the search does not match is dimmed", (await opacity(page, B.id)) < 0.5, true);
  check("a node with a reply for the person is not", await opacity(page, A.id), 1);
  await shot(page, "us5", "search", "A search dims Back Office; Front Desk, which has a reply, stays visible");
  await page.locator("[data-agent-search]").fill("");

  // ── the node leads to the same story ──────────────────────────────
  await page.locator(`[data-orbit-node][data-agent-id="${A.id}"]`).click();
  await sleep(2000);
  await switchTo(page, R.id);
  check("opening the agent from its node clears the mark", await ringBecomes(page, A.id, null), null);

  await control("/finish", { agent: "B" });
  await sleep(1500);
  await switchTo(page, B.id);
  await sleep(1500);
  checkClean("orbit", page);
} finally {
  await close();
}
process.exit(summary() ? 1 : 0);
