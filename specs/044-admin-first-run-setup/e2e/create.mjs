// US3: the Rancher is created by one action, shown as stages that follow
// facts, with the failure at the stage it happened and a retry.
// quickstart.md scenario 1 (steps 4 and 5) and scenario 5.
//
//   node specs/044-admin-first-run-setup/e2e/create.mjs
//
// The failed seed is provoked for real: the script stops the local MinIO
// container (`docker stop`), presses the button, starts it again and retries.
// Run it only against the scratch stack. `--skip-outage` leaves MinIO alone.
//
// With WORKFLOW_PROVIDER=mock (no cluster) the agent is created and never
// comes online: the last two stages stay "running". That is the honest state
// of such a stack and is what this asserts; "ready" and the first reply need
// a cluster that can start a pod.
import { execFileSync } from "node:child_process";
import {
  ADMIN,
  OWNER,
  WIDTHS,
  addModel,
  api,
  check,
  close,
  ensureOwner,
  horizontalOverflow,
  launch,
  newPerson,
  quiet,
  rancherStatus,
  resetInstall,
  setBundledStorage,
  settle,
  shot,
  signIn,
  sleep,
  summary,
  visibleText,
  writeSheet,
} from "./lib.mjs";

const SKIP_OUTAGE = process.argv.includes("--skip-outage");
const MINIO = process.env.E2E_MINIO_CONTAINER ?? "cleanslice-ranch-minio-1";
const stage = (page, id) => page.getAttribute(`[data-stage="${id}"]`, "data-stage-state");

async function minio(action) {
  // No shell: the container name comes from the environment.
  execFileSync("docker", [action, MINIO], { stdio: "ignore" });
  if (action !== "start") return;
  for (let i = 0; i < 60; i += 1) {
    try {
      const res = await fetch("http://localhost:9000/minio/health/live");
      if (res.ok) return;
    } catch {
      // not up yet
    }
    await sleep(1000);
  }
  throw new Error("MinIO did not come back");
}

async function ranchers(token) {
  const list = (await api("/agents", { token })).data ?? [];
  return list.filter((a) => a.isAdmin || a.name === "Rancher");
}

const token = await ensureOwner();
await launch();

for (const [w, viewport] of WIDTHS) {
  console.log(`\n── One button, ${w}px`);
  await resetInstall(token);
  await addModel(token);
  await setBundledStorage(token);

  const page = await newPerson(viewport);
  await signIn(page, OWNER);
  await page.waitForSelector('[data-action="create-rancher"]');
  check(`${w}: the last step is open with one button and no stage yet`,
    (await page.locator("[data-rancher-stages]").count()) === 0);

  // The bar is what it says: two of three.
  await sleep(500);
  const bar = await page.evaluate(() => {
    const track = document.querySelector('[data-setup] [role="progressbar"]');
    const fill = track?.firstElementChild;
    return track && fill ? fill.getBoundingClientRect().width / track.getBoundingClientRect().width : -1;
  });
  check(`${w}: the progress bar is two thirds wide`, Math.abs(bar - 2 / 3) < 0.02, bar.toFixed(3));

  if (!SKIP_OUTAGE && w === "1440") {
    console.log("   stopping MinIO to make the seed fail");
    await minio("stop");
    try {
      await page.click('[data-action="create-rancher"]');
      await page.waitForSelector('[data-stage="template"][data-stage-state="failed"]', { timeout: 60000 });
      check(`${w}: with storage down, the first line fails`, true);
      check(`${w}: the lines after it wait`, (await stage(page, "starting")) === "waiting" && (await stage(page, "ready")) === "waiting");
      const reason = await visibleText(page, '[data-stage="template"] [data-stage-reason]');
      check(`${w}: the reason is shown at that line`, reason.trim().length > 0, reason.slice(0, 120));
      check(`${w}: a retry is offered there`, (await page.locator('[data-action="retry-rancher"]').count()) === 1);
      check(`${w}: no agent was created`, (await ranchers(token)).length === 0);
      await shot(page, `create-seed-failed-${w}`, "Storage down: the first stage failed, with the storage's own words and a retry.");
    } finally {
      await minio("start");
    }
    await page.click('[data-action="retry-rancher"]');
  } else {
    await page.click('[data-action="create-rancher"]');
  }

  await page.waitForSelector('[data-stage="template"][data-stage-state="done"]', { timeout: 90000 });
  check(`${w}: the template stage completes`, true);
  await page.waitForFunction(
    () => document.querySelector('[data-stage="starting"]')?.getAttribute("data-stage-state") !== "waiting",
    null,
    { timeout: 30000 },
  );
  const starting = await stage(page, "starting");
  check(`${w}: the Rancher is starting`, starting === "running" || starting === "done", String(starting));
  check(`${w}: no further input was asked for`, (await page.locator('[data-setup-step="rancher"] input').count()) === 0);
  check(`${w}: the button gave way to the lines`, (await page.locator('[data-action="create-rancher"]').count()) === 0);
  check(`${w}: the stages fit the width`, (await horizontalOverflow(page)) <= 0);
  await shot(page, `create-stages-${w}`, "One press: the template is made, the Rancher is starting.");

  const status = await rancherStatus(token);
  check(`${w}: the server has the template with its files and the admin agent`,
    !!status.template && status.templateSeeded && status.hasAdmin);
  check(`${w}: exactly one Rancher`, (await ranchers(token)).length === 1);
  check(`${w}: it got the connected model`, status.admin?.llmCredentialId === status.rancherLlm?.id);

  // Pressing again from another browser while it exists creates nothing.
  const again = await api("/rancher/agent", { method: "POST", token });
  check(`${w}: asking again answers 200 with the same agent`, again.status === 200 && again.data?.id === status.admin?.id, String(again.status));
  check(`${w}: still exactly one Rancher`, (await ranchers(token)).length === 1);

  // Leaving and coming back: the page is the chat, which says where the
  // start has got to; setup is not shown again.
  await page.goto(`${ADMIN}/agents`);
  await settle(page);
  await page.goto(`${ADMIN}/rancher`);
  await settle(page, 1500);
  check(`${w}: coming back finds the chat, not setup`, (await page.locator("[data-setup]").count()) === 0);
  check(`${w}: the menu entry is plain "Rancher" again`,
    (await page.locator('[data-menu-item="rancher"]').first().getAttribute("data-menu-badge").catch(() => null)) === null);
  // The chat nobody has written in says what the Rancher is for, and does
  // not claim more than the connection does.
  await page.waitForSelector("[data-rancher-welcome]", { timeout: 15000 });
  const online = (await page.getAttribute("[data-rancher-welcome]", "data-rancher-online")) === "true";
  const welcome = await visibleText(page, "[data-rancher-welcome]");
  check(`${w}: the welcome says "ready" only when the Rancher is online`,
    online ? /is ready/.test(welcome) : /not online yet/.test(welcome), welcome.split("\n")[0]);
  check(`${w}: three suggestions and a way to do it by hand`,
    (await page.locator("[data-suggestion]").count()) === 3 &&
      (await page.locator('[data-action="create-agent-myself"]').getAttribute("href")) === "/agents/create");
  const first = (await page.locator("[data-suggestion]").first().innerText()).trim();
  page.requests.length = 0;
  await page.locator("[data-suggestion]").first().click();
  await sleep(300);
  check(`${w}: a suggestion lands in the message box`, (await page.locator("textarea").first().inputValue()) === first);
  check(`${w}: and nothing is sent`, (await page.locator("[data-rancher-welcome]").count()) === 1);
  await shot(page, `create-after-${w}`, "Back on the page after creation: the Rancher's chat, with a suggestion in the box.");
  // The draft is the conversation's and is kept: empty it for the next run.
  await page.locator("textarea").first().fill("");
  await sleep(700);
  quiet(page, `${w} create`);
}

console.log("\n── Two browsers press at once");
{
  await resetInstall(token);
  await addModel(token);
  await setBundledStorage(token);
  const a = await newPerson();
  const b = await newPerson();
  await signIn(a, OWNER);
  await signIn(b, OWNER);
  await a.waitForSelector('[data-action="create-rancher"]');
  await b.waitForSelector('[data-action="create-rancher"]');
  await Promise.all([a.click('[data-action="create-rancher"]'), b.click('[data-action="create-rancher"]')]);
  await a.waitForSelector('[data-stage="template"][data-stage-state="done"]', { timeout: 90000 });
  await b.waitForSelector('[data-stage="template"][data-stage-state="done"]', { timeout: 90000 });
  await sleep(1500);
  const made = await ranchers(token);
  check("two presses made one Rancher", made.length === 1, String(made.length));
  const templates = ((await api("/templates", { token })).data ?? []).filter((t) => t.id === "template-rancher");
  check("and one template", templates.length === 1, String(templates.length));
  check("neither browser shows a failure",
    (await a.locator('[data-stage-state="failed"]').count()) === 0 && (await b.locator('[data-stage-state="failed"]').count()) === 0);
  quiet(a, "first browser");
  quiet(b, "second browser");
}

await close();
console.log(`\nsheet: ${writeSheet("RANCH-31 first-run setup")}`);
process.exit(summary() ? 0 : 1);
