// CLEAN-285, User Story 3: the message box keeps what was typed.
//
//   node specs/041-agent-turn-indicators/e2e/draft.mjs [--only app|admin]
//
// Walks every way of leaving a chat and coming back to it, in both consoles,
// and asserts the unsent text each time: another agent, a page reload, a
// sent message, a new chat, another account in the same browser. Screenshots
// of the box before leaving and after returning go to E2E_OUT.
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
  launch,
  login,
  openChat,
  shot,
  signIn,
  signOut,
  sleep,
  summary,
  switchTo,
  type,
} from "./lib.mjs";

const A = AGENTS.A;
const B = AGENTS.B;
const only = arg("only");

/** The draft keys this browser holds, without their text. */
const draftKeys = (page) =>
  page.evaluate(() =>
    Object.keys(window.localStorage).filter((k) => k.startsWith("bridle:draft:")),
  );

/** Longer than the pause the console waits for before it writes a draft. */
const afterWrite = () => sleep(500);

async function appWide() {
  const page = await login("app", "owner", WIDE);

  // ── another agent, without loading the page again ──────────────────
  await openChat(page, A.id);
  await type(page, "Half a thought for Front Desk");
  await shot(page, "us3", "app-typed", "Typed for Front Desk, not sent");

  await switchTo(page, B.id);
  check("app: another agent's box starts empty", await boxText(page), "");
  await type(page, "And another one for Back Office");

  await switchTo(page, A.id);
  check(
    "app: back at the first agent, its text is there",
    await boxText(page),
    "Half a thought for Front Desk",
  );
  await shot(page, "us3", "app-returned", "Back at Front Desk: the text is still there");

  await switchTo(page, B.id);
  check(
    "app: and the second agent kept its own",
    await boxText(page),
    "And another one for Back Office",
  );

  // ── a page reload ───────────────────────────────────────────────────
  await afterWrite();
  await page.reload();
  await composer(page).waitFor({ timeout: 30_000 });
  await sleep(800);
  check(
    "app: after a reload the text is there",
    await boxText(page),
    "And another one for Back Office",
  );
  await shot(page, "us3", "app-reloaded", "After a page reload");
  await openChat(page, A.id);
  check(
    "app: and the other agent's, read from the browser's storage",
    await boxText(page),
    "Half a thought for Front Desk",
  );
  const keys = await draftKeys(page);
  check("app: one stored draft per conversation", keys.length, 2);
  check(
    "app: every stored draft carries an account id",
    keys.every((k) => k.split(":").length >= 4 && !k.includes(":undefined:")),
    true,
  );

  // ── sent: the box is empty and stays empty ─────────────────────────
  await composer(page).press("Enter");
  await sleep(1500);
  check("app: sending empties the box", await boxText(page), "");
  await switchTo(page, B.id);
  await switchTo(page, A.id);
  check("app: and it is still empty on return", await boxText(page), "");
  await afterWrite();
  check("app: the sent draft left storage", (await draftKeys(page)).length, 1);

  // ── a new chat starts with an empty box ────────────────────────────
  await sleep(1500); // the echo, so there is a conversation to close
  await type(page, "Written before New chat");
  await afterWrite();
  const trigger = page.locator('button[aria-haspopup="dialog"][aria-describedby]').first();
  const canReset = await trigger.isEnabled().catch(() => false);
  if (canReset) {
    await trigger.click();
    await page.locator('[role="dialog"][aria-modal="true"] button').last().click();
    await sleep(2500);
    check("app: New chat empties the box", await boxText(page), "");
    await afterWrite();
    check(
      "app: and the old draft does not come back after a reload",
      (await draftKeys(page)).some((k) => k.endsWith(`:${A.id}`)),
      false,
    );
  } else {
    check("app: New chat could be pressed", canReset, true);
  }

  // ── two people, one browser ────────────────────────────────────────
  await type(page, "Owner's unsent words");
  await afterWrite();
  await signOut(page);
  await signIn(page, "app", "user");
  await openChat(page, A.id);
  check("app: the next account is offered no draft", await boxText(page), "");
  await shot(page, "us3", "app-other-account", "Another account, same browser: nothing is offered");
  await type(page, "User's unsent words");
  await afterWrite();
  await signOut(page);
  await signIn(page, "app", "owner");
  await openChat(page, A.id);
  check(
    "app: the first account finds its own draft again",
    await boxText(page),
    "Owner's unsent words",
  );
  await shot(page, "us3", "app-own-draft-back", "The first account signs back in: its draft is there");

  checkClean("app 1440", page);
}

async function appPhone() {
  const page = await login("app", "owner", PHONE);
  await openChat(page, A.id);
  await type(page, "Typed on a phone");
  await shot(page, "us3", "app-typed", "Typed, not sent");
  await afterWrite();
  await openChat(page, B.id);
  check("app 390: another agent's box starts empty", await boxText(page), "");
  await openChat(page, A.id);
  check("app 390: the text is there on return", await boxText(page), "Typed on a phone");
  await shot(page, "us3", "app-returned", "Back at the agent: the text is still there");
  checkClean("app 390", page);
}

async function admin(viewport, label) {
  const page = await login("admin", "owner", viewport);

  await openChat(page, A.id);
  await type(page, "Operator's note for Front Desk");
  await shot(page, "us3", "admin-typed", "Admin console: typed, not sent");
  await afterWrite();

  await openChat(page, B.id);
  check(`${label}: another agent's box starts empty`, await boxText(page), "");
  await type(page, "And one for Back Office");
  await afterWrite();

  await openChat(page, A.id);
  check(
    `${label}: back at the first agent, its text is there`,
    await boxText(page),
    "Operator's note for Front Desk",
  );
  await shot(page, "us3", "admin-returned", "Admin console: back at the agent, the text is there");

  await page.reload();
  await composer(page).waitFor({ timeout: 30_000 });
  await sleep(800);
  check(
    `${label}: after a reload the text is there`,
    await boxText(page),
    "Operator's note for Front Desk",
  );

  await openChat(page, B.id);
  check(
    `${label}: and the second agent kept its own`,
    await boxText(page),
    "And one for Back Office",
  );

  await composer(page).press("Enter");
  await sleep(1500);
  check(`${label}: sending empties the box`, await boxText(page), "");
  await page.reload();
  await composer(page).waitFor({ timeout: 30_000 });
  await sleep(800);
  check(`${label}: and it is still empty after a reload`, await boxText(page), "");

  checkClean(label, page);
}

await launch();
try {
  if (!only || only === "app") {
    await appWide();
    await appPhone();
  }
  if (!only || only === "admin") {
    await admin(WIDE, "admin 1440");
    await admin(PHONE, "admin 390");
  }
} finally {
  await close();
}
process.exit(summary() ? 1 : 0);
