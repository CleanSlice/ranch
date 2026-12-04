// US5: storage settings say the truth and lead back to setup.
// quickstart.md scenario 4.
//
//   node specs/044-admin-first-run-setup/e2e/storage.mjs
import {
  ADMIN,
  API,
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
  sleep,
  summary,
  visibleText,
  writeSheet,
} from "./lib.mjs";

const field = (name) => `[id="integrations.${name}"]`;
const saves = (page) =>
  page.requests.filter((r) => r.method === "PUT" && r.path.startsWith("/settings/")).length;
const pathOf = (page) => new URL(page.url()).pathname;

const token = await ensureOwner();
await launch();

for (const [w, viewport] of WIDTHS) {
  console.log(`\n── Storage settings, ${w}px`);
  await resetInstall(token);
  const page = await newPerson(viewport);
  await signIn(page, OWNER);
  await page.goto(`${ADMIN}/settings/storage`);
  await page.waitForSelector(field("s3_bucket"));
  await settle(page);
  page.requests.length = 0;

  // Nothing stored: the fields look empty, nothing claims to be saved.
  const names = ["s3_bucket", "s3_endpoint", "s3_endpoint_agent", "aws_region", "aws_access_key_id", "aws_secret_access_key"];
  const values = await Promise.all(names.map((n) => page.inputValue(field(n))));
  const placeholders = await Promise.all(names.map((n) => page.getAttribute(field(n), "placeholder")));
  check(`${w}: six empty fields`, values.every((v) => v === ""), JSON.stringify(values));
  check(`${w}: no placeholder repeats a default`, placeholders.every((p) => p === "Not set"), JSON.stringify(placeholders));
  check(`${w}: Save is disabled while nothing would be sent`, await page.isDisabled('[data-action="save-settings"]'));
  check(`${w}: nothing says "Saved"`, (await page.locator("[data-saved-at]").count()) === 0);
  check(`${w}: the setting keys are hidden`, (await page.locator("[data-setting-key]").count()) === 0);
  check(`${w}: the page says it is a step of setup`, /Step 2 of setup/.test(await visibleText(page, "[data-setup-banner]")));
  check(`${w}: and offers to save and go back`, (await page.locator('[data-action="save-and-continue"]').count()) === 1);
  check(`${w}: the form fits the width`, (await horizontalOverflow(page)) <= 0);
  await shot(page, `storage-empty-${w}`, "Nothing stored: empty fields, Save disabled, the setup banner, no keys.");

  // The local values are an action; filling is not saving.
  await page.getByRole("button", { name: "Use localhost values" }).click();
  check(`${w}: "Use localhost values" fills the fields`, (await page.inputValue(field("s3_bucket"))) === "ranch-agent-data");
  check(`${w}: and saves nothing by itself`, saves(page) === 0 && (await page.locator("[data-saved-at]").count()) === 0);
  check(`${w}: Save is enabled now`, !(await page.isDisabled('[data-action="save-settings"]')));

  await page.click('[data-action="save-and-continue"]');
  await page.waitForURL((url) => url.pathname === "/rancher", { timeout: 15000 });
  await page.waitForSelector('[data-setup-step="storage"][data-step-state="done"]', { timeout: 15000 });
  check(`${w}: the first save sent six settings`, saves(page) === 6, String(saves(page)));
  check(`${w}: and returned to setup with the step done`, pathOf(page) === "/rancher");
  check(`${w}: the server agrees`, (await rancherStatus(token)).hasS3 === true);

  // Back on the settings page, with values stored.
  await page.goto(`${ADMIN}/settings/storage`);
  await page.waitForSelector(field("s3_bucket"));
  await settle(page);
  page.requests.length = 0;
  check(`${w}: the stored values are shown as values`, (await page.inputValue(field("aws_region"))) === "us-east-1");
  check(`${w}: a key is never shown back`,
    (await page.inputValue(field("aws_secret_access_key"))) === "" &&
      (await page.getAttribute(field("aws_secret_access_key"), "placeholder")) === "Set · replace");
  check(`${w}: Save is disabled again`, await page.isDisabled('[data-action="save-settings"]'));
  check(`${w}: no mention of setup once the step is done`, (await page.locator("[data-setup-banner]").count()) === 0);

  await page.click('[data-action="toggle-setting-keys"]');
  check(`${w}: the keys appear when asked for`, (await page.locator("[data-setting-key]").count()) === 6);

  // A refused save says so and does not say "Saved".
  await page.route(`${API}/settings/**`, (route) =>
    route.request().method() === "PUT"
      ? route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ message: "storage refused this" }) })
      : route.continue(),
  );
  await page.fill(field("aws_region"), "eu-west-1");
  await page.click('[data-action="save-settings"]');
  await page.waitForSelector("[data-save-error]", { timeout: 10000 });
  check(`${w}: a refused save shows a reason`, (await visibleText(page, "[data-save-error]")).trim().length > 0);
  check(`${w}: and does not say "Saved"`, (await page.locator("[data-saved-at]").count()) === 0);
  check(`${w}: the typed value is kept`, (await page.inputValue(field("aws_region"))) === "eu-west-1");
  await page.unroute(`${API}/settings/**`);
  page.problems.length = 0; // the 500 above was asked for

  // An accepted save says so, once, and stops saying so when the form changes.
  page.requests.length = 0;
  await page.click('[data-action="save-settings"]');
  await page.waitForSelector("[data-saved-at]", { timeout: 10000 });
  check(`${w}: an accepted save sends the one changed setting and says "Saved"`, saves(page) === 1, String(saves(page)));
  await shot(page, `storage-saved-${w}`, "A change accepted: one request, 'Saved at', Save disabled again, keys shown on request.");
  await page.fill(field("aws_region"), "us-east-1");
  await sleep(200);
  check(`${w}: "Saved" goes away when the form differs again`, (await page.locator("[data-saved-at]").count()) === 0);
  quiet(page, `${w} storage`);
}

await close();
console.log(`\nsheet: ${writeSheet("RANCH-31 first-run setup")}`);
process.exit(summary() ? 0 : 1);
