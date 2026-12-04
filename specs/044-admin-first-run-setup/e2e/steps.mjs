// US2 and US6: the model and storage steps are done on the setup page, and
// the page is written in the words of what the person gets.
// quickstart.md scenario 1 (steps 1 to 3) and the refused-key case of 5.
//
//   node specs/044-admin-first-run-setup/e2e/steps.mjs
//
// The non-local case (scenario 8) needs the API started with a baked version
// (`RANCH_VERSION=0.0.0-test node dist/main`); run with `--non-local` then.
import {
  ADMIN,
  FAKE_MODEL_KEY,
  OWNER,
  WIDTHS,
  check,
  close,
  ensureOwner,
  horizontalOverflow,
  launch,
  newPerson,
  quiet,
  rancherStatus,
  resetInstall,
  settle,
  shot,
  signIn,
  summary,
  visibleText,
  writeSheet,
} from "./lib.mjs";

const NON_LOCAL = process.argv.includes("--non-local");
const pathOf = (page) => new URL(page.url()).pathname;
const stepState = (page, id) => page.getAttribute(`[data-setup-step="${id}"]`, "data-step-state");
const menuBadge = (page) =>
  page.locator('[data-menu-item="rancher"]').first().getAttribute("data-menu-badge").catch(() => null);

/** Configuration language that must not be in the main text of setup. */
const CONFIG_WORDS = ["s3_bucket", "aws_", "IRSA", "RANCH_ADMIN", "template-rancher", "LLM_"];

const token = await ensureOwner();
await launch();

if (NON_LOCAL) {
  await resetInstall(token);
  const status = await rancherStatus(token);
  check("the API says this is not a local install", status.local === false, String(status.local));
  const page = await newPerson();
  await signIn(page, OWNER);
  await page.waitForSelector("[data-setup]");
  await page.click('[data-setup-step="storage"] [data-action="open-step"]');
  await page.waitForSelector("[data-storage-own-fields]");
  check("no bundled storage is offered", (await page.locator("[data-storage-option]").count()) === 0);
  check("six empty fields are", (await page.locator("[data-storage-own-fields] input").count()) === 6);
  await shot(page, "steps-storage-non-local-1440", "Not a local install: the storage step has no bundled option.");
  quiet(page, "non-local");
  await close();
  writeSheet("RANCH-31 first-run setup");
  process.exit(summary() ? 0 : 1);
}

for (const [w, viewport] of WIDTHS) {
  console.log(`\n── Steps 1 and 2 in place, ${w}px`);
  await resetInstall(token);
  check(`${w}: the API says this is a local install`, (await rancherStatus(token)).local === true);

  const page = await newPerson(viewport);
  await signIn(page, OWNER);
  await page.waitForSelector("[data-setup]");

  // What the page says before anything is opened.
  const text = await visibleText(page, "[data-setup]");
  const leaked = CONFIG_WORDS.filter((word) => text.includes(word));
  check(`${w}: no configuration key in the text of setup`, leaked.length === 0, leaked.join(", "));
  check(`${w}: it says what the Rancher is`, /sets up other agents/.test(text));
  check(
    `${w}: no same-tab link carries an external-link icon`,
    (await page.locator('[data-setup] a[href^="/"] svg.tabler-icon-external-link').count()) === 0,
  );
  check(
    `${w}: the last step names what is missing and offers no greyed button`,
    (await stepState(page, "rancher")) === "blocked" &&
      (await page.locator('[data-action="go-to-model"]').count()) === 1 &&
      (await page.locator('[data-action="go-to-storage"]').count()) === 1 &&
      (await page.locator('[data-action="create-rancher"]').count()) === 0,
  );

  // A refused save: the server rejects a model with no name.
  await page.fill("#apiKey", FAKE_MODEL_KEY);
  await page.click('[data-setup-step="model"] button[type=submit]');
  await settle(page, 300);
  check(`${w}: an incomplete model is not sent and the step stays open`, (await stepState(page, "model")) === "open");
  check(`${w}: what was typed is kept`, (await page.inputValue("#apiKey")) === FAKE_MODEL_KEY);

  // Step 1.
  await page.fill("#model", "claude-sonnet-4-5");
  await page.fill("#apiKey", FAKE_MODEL_KEY);
  await shot(page, `steps-model-${w}`, "Step 1 filled in on the setup page.");
  await page.click('[data-setup-step="model"] button[type=submit]');
  await page.waitForSelector('[data-setup-step="model"][data-step-state="done"]', { timeout: 15000 });
  check(`${w}: the model step folds to one line naming the model`,
    /claude-sonnet-4-5/.test(await visibleText(page, '[data-setup-step="model"] [data-step-summary]')));
  check(`${w}: the storage step opens by itself`, (await page.getAttribute("[data-setup]", "data-setup-open")) === "storage");
  check(`${w}: the page did not navigate`, pathOf(page) === "/rancher");
  if (w === "1440") check(`${w}: the menu count followed, with no reload`, (await menuBadge(page)) === "1 of 3");
  check(`${w}: the key is not shown back`, !(await visibleText(page, "[data-setup]")).includes(FAKE_MODEL_KEY));

  // Step 2: bundled, the values as values, nothing typed.
  await page.waitForSelector('[data-storage-option="bundled"][aria-checked="true"]');
  const bundled = await visibleText(page, "[data-storage-bundled-values]");
  check(`${w}: the bundled storage is the selected option, its values printed`,
    bundled.includes("ranch-agent-data") && bundled.includes("http://localhost:9000") && bundled.includes("us-east-1"));
  check(`${w}: the two keys are not printed`, !bundled.includes("minioadmin"));
  check(`${w}: there is nothing to type`, (await page.locator('[data-setup-step="storage"] input').count()) === 0);
  await shot(page, `steps-storage-${w}`, "Step 2: bundled local storage selected, values shown, one button.");
  check(`${w}: setup fits the width`, (await horizontalOverflow(page)) <= 0);

  page.requests.length = 0;
  await page.click('[data-action="save-storage"]');
  await page.waitForSelector('[data-setup-step="storage"][data-step-state="done"]', { timeout: 15000 });
  const writes = page.requests.filter((r) => r.method === "PUT" && r.path.startsWith("/settings/integrations/"));
  check(`${w}: one click saved six settings`, writes.length === 6, String(writes.length));
  check(`${w}: the storage step folds to "Bundled local storage"`,
    /Bundled local storage/.test(await visibleText(page, '[data-setup-step="storage"] [data-step-summary]')));
  check(`${w}: the last step opens, with its one button`,
    (await stepState(page, "rancher")) === "open" && (await page.locator('[data-action="create-rancher"]').count()) === 1);
  if (w === "1440") check(`${w}: the menu says 2 of 3`, (await menuBadge(page)) === "2 of 3");
  const status = await rancherStatus(token);
  check(`${w}: the server agrees: a model and storage`, status.hasLlm && status.hasS3);
  await shot(page, `steps-ready-to-create-${w}`, "Steps 1 and 2 folded, step 3 open with one button.");

  // Change: a done step reopens with what it holds.
  await page.click('[data-setup-step="model"] [data-action="change-step"]');
  await page.waitForSelector('[data-setup-step="model"][data-step-expanded="true"]');
  check(`${w}: Change reopens the model with its values, the key empty`,
    (await page.inputValue("#model")) === "claude-sonnet-4-5" && (await page.inputValue("#apiKey")) === "");
  await page.click('[data-setup-step="model"] [data-action="close-step"]');

  // Details hold the configuration names, and only there.
  await page.click('[data-setup-step="rancher"] [data-action="toggle-step-details"]');
  check(`${w}: the configuration names are under Details`,
    (await visibleText(page, '[data-setup-step="rancher"] [data-step-details]')).includes("template-rancher"));

  quiet(page, `${w} steps`);
}

await close();
console.log(`\nsheet: ${writeSheet("RANCH-31 first-run setup")}`);
process.exit(summary() ? 0 : 1);
