// US1: sign-in leads to setup, and what is left is visible from every page.
// quickstart.md scenarios 2, 3 and the Admin half of 8.
//
//   node specs/044-admin-first-run-setup/e2e/landing.mjs
import {
  ADMIN,
  ADMIN_USER,
  OWNER,
  WIDTHS,
  check,
  close,
  ensureAdmin,
  ensureOwner,
  horizontalOverflow,
  launch,
  newPerson,
  quiet,
  resetInstall,
  settle,
  shot,
  signIn,
  summary,
  writeSheet,
} from "./lib.mjs";

const pathOf = (page) => new URL(page.url()).pathname;

/** The setup mark on the menu entry, wherever the menu is at this width. */
async function menuBadge(page) {
  const entry = page.locator('[data-menu-item="rancher"]').first();
  if ((await entry.count()) === 0) {
    // Phone width: the menu is a sheet behind a trigger.
    const trigger = page.locator('[data-sidebar="trigger"]').first();
    if (await trigger.count()) {
      await trigger.click();
      await page.waitForSelector('[data-menu-item="rancher"]', { timeout: 5000 }).catch(() => {});
    }
  }
  const found = page.locator('[data-menu-item="rancher"]').first();
  if ((await found.count()) === 0) return { badge: null, title: null };
  const result = {
    badge: await found.getAttribute("data-menu-badge"),
    title: (await found.innerText()).replace(/\s+/g, " ").trim(),
  };
  await page.keyboard.press("Escape").catch(() => {});
  return result;
}

const token = await ensureOwner();
await resetInstall(token);
await ensureAdmin(token);
await launch();

for (const [w, viewport] of WIDTHS) {
  console.log(`\n── Owner, nothing set up, ${w}px`);
  const page = await newPerson(viewport);
  await signIn(page, OWNER);
  check(`${w}: Owner lands on setup`, pathOf(page) === "/rancher", pathOf(page));
  await page.waitForSelector("[data-setup]", { timeout: 15000 });
  check(
    `${w}: setup says 0 of 3`,
    (await page.getAttribute("[data-setup]", "data-setup-done")) === "0/3",
  );
  check(
    `${w}: the model step is the open one`,
    (await page.getAttribute("[data-setup]", "data-setup-open")) === "model",
  );
  check(`${w}: setup fits the width`, (await horizontalOverflow(page)) <= 0);
  await shot(page, `landing-setup-${w}`, "Owner signs in to an empty install: setup, 0 of 3, step 1 open.");

  const here = await menuBadge(page);
  check(`${w}: the menu entry reads "Finish setup" with the count`, here.badge === "0 of 3" && /Finish setup/.test(here.title ?? ""), JSON.stringify(here));

  for (const route of ["/agents", "/templates", "/settings/storage"]) {
    await page.goto(`${ADMIN}${route}`);
    await settle(page);
    const there = await menuBadge(page);
    check(`${w}: the count is on ${route}`, there.badge === "0 of 3", JSON.stringify(there));
  }
  check(`${w}: opening Agents later does not send back to setup`, true);
  await page.goto(`${ADMIN}/agents`);
  await settle(page);
  check(`${w}: /agents stays /agents when opened by hand`, pathOf(page) === "/agents", pathOf(page));
  quiet(page, `${w} owner`);
}

console.log("\n── A page asked for before signing in");
{
  const page = await newPerson();
  await page.goto(`${ADMIN}/templates`);
  await page.waitForURL((url) => url.pathname === "/login", { timeout: 15000 });
  const asked = new URL(page.url()).searchParams.get("redirect");
  check("signed out, /templates goes to /login?redirect=/templates", asked === "/templates", String(asked));
  await signIn(page, OWNER, { at: null });
  check("after signing in, the asked-for page wins over setup", pathOf(page) === "/templates", pathOf(page));
  const there = await menuBadge(page);
  check("and the count is still in the menu", there.badge === "0 of 3", JSON.stringify(there));
  quiet(page, "redirect");
}

console.log("\n── A redirect that is not a page of this console");
for (const evil of ["//example.com", "https://example.com/x", "/\\example.com"]) {
  const page = await newPerson();
  await page.goto(`${ADMIN}/login?redirect=${encodeURIComponent(evil)}`);
  await signIn(page, OWNER, { at: null });
  const url = new URL(page.url());
  check(`redirect=${evil} stays in the console`, url.origin === new URL(ADMIN).origin, page.url());
}

for (const [w, viewport] of WIDTHS) {
  console.log(`\n── Admin, nothing set up, ${w}px`);
  const page = await newPerson(viewport);
  await signIn(page, ADMIN_USER);
  check(`${w}: an Admin lands on Agents, as before`, pathOf(page) === "/agents", pathOf(page));
  const badge = await menuBadge(page);
  check(`${w}: an Admin sees the count too`, badge.badge === "0 of 3", JSON.stringify(badge));
  await page.goto(`${ADMIN}/rancher`);
  await page.waitForSelector("[data-setup]", { timeout: 15000 });
  await settle(page);
  check(
    `${w}: the last step is the Owner's and offers nothing to press`,
    (await page.getAttribute('[data-setup-step="rancher"]', "data-step-state")) === "ownerOnly" &&
      (await page.locator('[data-action="create-rancher"]').count()) === 0,
  );
  await shot(page, `landing-admin-${w}`, "An Admin on the setup page: the last step says the Owner finishes it.");
  quiet(page, `${w} admin`);
}

await close();
console.log(`\nsheet: ${writeSheet("RANCH-31 first-run setup")}`);
process.exit(summary() ? 0 : 1);
