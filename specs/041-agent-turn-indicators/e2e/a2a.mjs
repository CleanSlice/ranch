// RANCH-3 (spec 041, User Story 6): one agent asks another, and the console
// shows it.
//
//   node specs/041-agent-turn-indicators/e2e/a2a.mjs
//
// The Owner sends Front Desk a task it hands to Back Office through the real
// `ask_agent` tool. While the question is open the header and the row of
// Front Desk must say it is asking Back Office, Back Office must say it is
// answering Front Desk, and the map must draw the question between the two
// nodes, wider toward the asked one. When Back Office answers the map rests.
// A question answered in a third of a second must still be seen; one to an
// agent that is not there must be shown as failed, in words too. A second
// person must learn nothing of it; and when that person's own agent asks an
// agent they may not see, they are told "another agent" and shown no line,
// while the Owner, who manages both, sees the fact. Pictures go to E2E_OUT.
import {
  ACCOUNTS,
  AGENTS,
  PHONE,
  WIDE,
  check,
  checkClean,
  close,
  control,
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
  switchTo,
  turnReady,
} from "./lib.mjs";

const A = AGENTS.A; // Front Desk, the one that asks
const B = AGENTS.B; // Back Office, the one that is asked

/** The questions drawn on the map, each with its look, ends and widths. */
const drawn = (page) =>
  page.evaluate(() =>
    Array.from(document.querySelectorAll("[data-orbit-exchange]")).map((el) => {
      const points = (el.getAttribute("d") ?? "")
        .replace("M ", "")
        .replace(" Z", "")
        .split(" L ")
        .map((pair) => pair.split(" ").map(Number));
      const width = (i) => {
        const p = points[i];
        const q = points[points.length - 1 - i];
        return p && q ? Math.hypot(p[0] - q[0], p[1] - q[1]) : 0;
      };
      const half = points.length / 2;
      return {
        look: el.getAttribute("data-look"),
        from: el.getAttribute("data-from"),
        to: el.getAttribute("data-to"),
        startWidth: Math.round(width(0) * 10) / 10,
        endWidth: Math.round(width(half - 1) * 10) / 10,
      };
    }),
  );

/**
 * Whether a line of the console names this agent. The words around the name
 * are the console's own, in whatever language it runs in; the name is not.
 */
const named = (word, name) => String(word ?? "").toLowerCase().includes(name.toLowerCase());

const sparks = (page) => page.locator("[data-orbit-exchange-spark]").count();

/** The ring on an agent's node of the map: its kind, or null. */
const nodeKind = (page, agentId) =>
  page.evaluate((id) => {
    const node = document.querySelector(`[data-orbit-node][data-agent-id="${id}"]`);
    return node?.querySelector("[data-orbit-ring]")?.getAttribute("data-orbit-ring") ?? null;
  }, agentId);

async function until(read, wanted, timeoutMs = 10_000) {
  const end = Date.now() + timeoutMs;
  let seen;
  while (Date.now() < end) {
    seen = await read();
    if (JSON.stringify(seen) === JSON.stringify(wanted)) return seen;
    await sleep(150);
  }
  return seen;
}

/** Send a task that asks Back Office and play the turn up to the question. */
async function ask(page, tag = "#ask") {
  await control("/drop", { agent: "A" });
  await control("/drop", { agent: "B" });
  await send(page, `Can Ivanov come tomorrow at 10:30? ${tag}`);
  await turnReady("A");
  await nextFrame("A", 300); // typing
  await nextFrame("A", 300); // the step begins
  await nextFrame("A", 300); // the question is asked
}

await launch();
try {
  await control("/online", { agent: "B" });
  const page = await login("app", "owner", WIDE);
  await openChat(page, A.id);
  await setView(page, "list");

  // ── at rest ───────────────────────────────────────────────────────
  check("at rest nobody is asking or answering", [(await rowTurn(page, A.id)).kind, (await rowTurn(page, B.id)).kind], [null, null]);

  // ── the question is open: the list and the header ─────────────────
  await ask(page);
  await turnReady("B"); // Back Office has the question and waits to be played

  check("the header says Front Desk is asking Back Office", (await until(async () => (await headerTurn(page)).kind, "asking")), "asking");
  check("by name", named((await headerTurn(page)).word, B.name), true);
  check("its row says the same", await until(async () => (await rowTurn(page, A.id)).kind, "asking"), "asking");
  check("by name too", named((await rowTurn(page, A.id)).word, B.name), true);
  check("Back Office's row says it is answering", await until(async () => (await rowTurn(page, B.id)).kind, "answering"), "answering");
  check("and whom", named((await rowTurn(page, B.id)).word, A.name), true);
  await shot(page, "us6", "list-asking", "Front Desk asks Back Office: both rows and the header say so, by name");

  // ── another person learns nothing ─────────────────────────────────
  const other = await login("app", "user", WIDE);
  await openChat(other, A.id);
  await setView(other, "orbit");
  await sleep(1500);
  check(`${ACCOUNTS.user.email} sees no question on the map`, await drawn(other), []);
  check("and nothing on Front Desk's node", await nodeKind(other, A.id), null);

  // ── a phone ───────────────────────────────────────────────────────
  const phone = await login("app", "owner", PHONE);
  await openChat(phone, A.id);
  check("on a phone the header says it too", await until(async () => (await headerTurn(phone)).kind, "asking"), "asking");
  check("by name", named((await headerTurn(phone)).word, B.name), true);
  await shot(phone, "us6", "phone-asking", "The same on a phone");
  await phone.context().close();

  // ── the map ───────────────────────────────────────────────────────
  await setView(page, "orbit");
  const open = await until(async () => (await drawn(page)).map((e) => [e.look, e.from, e.to]), [["open", A.id, B.id]]);
  check("the map draws the question from Front Desk to Back Office", open, [["open", A.id, B.id]]);
  const [shape] = await drawn(page);
  check("thin at the asking agent, wide at the asked one", (shape?.startWidth ?? 0) < (shape?.endWidth ?? 0), true);
  check("a spark travels along it", await sparks(page), 1);
  check("Front Desk's node says it is asking", await until(() => nodeKind(page, A.id), "asking"), "asking");
  check("Back Office's node says it is answering", await until(() => nodeKind(page, B.id), "answering"), "answering");
  await shot(page, "us6", "orbit-asking", "The question on the map: the shape widens toward the asked agent");

  // Motion paused: the direction is still there, the spark is not.
  await page.locator("[data-motion-switch]").click();
  await sleep(400);
  check("with motion paused the spark is gone", await sparks(page), 0);
  check("and the shape still shows the direction", (await drawn(page)).length, 1);
  await shot(page, "us6", "orbit-asking-still", "Motion paused: the shape alone says who asks whom");
  await page.locator("[data-motion-switch]").click();
  await sleep(300);

  // ── the answer ────────────────────────────────────────────────────
  await control("/finish", { agent: "B" });
  check("when Back Office answers the map rests", await until(() => drawn(page), []), []);
  check("Back Office's node rests too", await until(() => nodeKind(page, B.id), null), null);
  // The page was reloaded to show the map and no longer has the step that
  // was open before it, so the node reads "waiting" or "analysing": working,
  // and no longer asking.
  await until(async () => (await nodeKind(page, A.id)) !== "asking", true);
  check("Front Desk goes on with its turn", ["analysing", "waiting"].includes(await nodeKind(page, A.id)), true);
  const told = (await control("/last-tool?agent=A")).result;
  check("and it was really answered, through the real tool", /echo|Moved|10:30/.test(JSON.stringify(told ?? "")), true);
  await shot(page, "us6", "orbit-answered", "Answered: the line rests and Front Desk works on");
  await control("/finish", { agent: "A" });
  await sleep(1500);

  // ── a question answered at once is still seen ─────────────────────
  let firstSeen = 0;
  let lastSeen = 0;
  await control("/drop", { agent: "A" });
  await send(page, "And the day after? #askquick");
  await turnReady("A");
  await nextFrame("A", 0);
  await nextFrame("A", 0);
  await control("/next", { agent: "A" });
  const watchUntil = Date.now() + 6000;
  while (Date.now() < watchUntil) {
    const now = Date.now();
    if ((await drawn(page)).length > 0) {
      if (!firstSeen) firstSeen = now;
      lastSeen = now;
    } else if (firstSeen && now - lastSeen > 600) {
      break;
    }
    await sleep(60);
  }
  check("an exchange of a third of a second is drawn", firstSeen > 0, true);
  check("for about a second at least", lastSeen - firstSeen >= 800, true);
  check("and not for ever", (await drawn(page)).length, 0);
  await control("/finish", { agent: "A" });
  await sleep(1500);

  // ── the asked agent is not there ──────────────────────────────────
  await control("/offline", { agent: "B" });
  await sleep(800);
  await ask(page);
  const failed = await until(async () => (await drawn(page)).map((e) => e.look), ["failed"], 5000);
  check("a question that failed is drawn as failed", failed, ["failed"]);
  check("steadily, with no spark", await sparks(page), 0);
  const failedLine = await headerTurn(page);
  check("the header says that the other agent did not answer", failedLine.kind, "ask_failed");
  check("naming Back Office", named(failedLine.word, B.name), true);
  await shot(page, "us6", "orbit-failed", "Back Office is not there: a steady red shape, and the header says so");
  check("after a few seconds it is gone", await until(() => drawn(page), [], 6000), []);
  await control("/finish", { agent: "A" });
  await control("/online", { agent: "B" });
  await sleep(2000);

  // ── somebody else's question: an unseen peer, and a manager's view ─
  await control("/drop", { agent: "A" });
  await control("/drop", { agent: "B" });
  await switchTo(page, AGENTS.R.id); // the Owner looks elsewhere
  await send(other, "Can I come tomorrow at 10:30? #askmasked");
  await turnReady("A");
  await nextFrame("A", 300);
  await nextFrame("A", 300);
  await nextFrame("A", 300);
  const asked = await turnReady("B", 8000).then(() => true, () => false);
  check("the question of a person who does not reach Back Office is still asked", asked, true);
  if (asked) {
    check("that person is told Front Desk is asking", await until(async () => (await headerTurn(other)).kind, "asking"), "asking");
    const masked = (await headerTurn(other)).word;
    check("with words, and without Back Office's name", [Boolean(masked), named(masked, B.name)], [true, false]);
    check("and is shown no line", await drawn(other), []);
    check("nor Back Office", await other.locator(`[data-agent-id="${B.id}"]`).count(), 0);
    await shot(other, "us6", "masked", "A person who may not see Back Office: 'Asking another agent', no line");

    const fact = await until(async () => (await drawn(page)).map((e) => [e.look, e.from, e.to]), [["open", A.id, B.id]]);
    check("the Owner, who manages both, sees that the two are talking", fact, [["open", A.id, B.id]]);
    check("Back Office's node says it is answering", await until(() => nodeKind(page, B.id), "answering"), "answering");
    check("Front Desk's node says nothing of the other person's conversation", await nodeKind(page, A.id), null);
    await shot(page, "us6", "manager-fact", "The Owner sees the fact: a line between the two, nothing of whose conversation");
    await control("/finish", { agent: "B" });
    check("and sees it rest", await until(() => drawn(page), []), []);
  }
  await control("/finish", { agent: "A" });
  await sleep(1500);

  checkClean("owner", page);
  checkClean("other account", other);
} finally {
  await control("/online", { agent: "B" }).catch(() => {});
  await close();
}
process.exit(summary() ? 1 : 0);
