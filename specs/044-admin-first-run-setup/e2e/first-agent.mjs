// US4: an Agents page with no agents is the form for the first one.
// quickstart.md scenario 6.
//
//   node specs/044-admin-first-run-setup/e2e/first-agent.mjs
import {
  ADMIN,
  API,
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

const pathOf = (page) => new URL(page.url()).pathname;
const modelShown = (page) => page.locator("[data-llm-select]").first().innerText();

async function addTemplate(token, name, description) {
  const res = await api("/templates", {
    method: "POST",
    token,
    body: {
      name,
      description,
      image: "ghcr.io/cleanslice/runtime:latest",
      defaultResources: { cpu: "500m", memory: "512Mi" },
    },
  });
  if (!res.ok) throw new Error(`add template: ${res.status} ${JSON.stringify(res.raw)}`);
  return res.data;
}

const token = await ensureOwner();
await launch();

for (const [w, viewport] of WIDTHS) {
  console.log(`\n── The first agent, ${w}px`);
  await resetInstall(token);
  const model = await addModel(token);
  await setBundledStorage(token);
  await addTemplate(token, "Docs Helper", "Answers questions from the documents you give it.");
  await addTemplate(token, "Blank", "An empty agent to shape yourself.");

  const page = await newPerson(viewport);
  await signIn(page, OWNER);
  await page.goto(`${ADMIN}/agents`);
  await page.waitForSelector("[data-first-agent] #name", { timeout: 20000 });
  await settle(page);

  const text = await visibleText(page, "[data-first-agent]");
  check(`${w}: the page says what to do, not that there is nothing`,
    /Create your first agent/.test(text) && !/No agents yet/.test(text));
  check(`${w}: templates are cards with their descriptions`,
    (await page.locator("[data-template-card]").count()) === 2 && /Answers questions from the documents/.test(text));
  check(`${w}: one template is selected`,
    (await page.locator('[data-template-card][aria-checked="true"]').count()) === 1);
  check(`${w}: the connected model is preselected, not "None"`,
    /claude-sonnet-4-5/.test(await modelShown(page)), await modelShown(page));
  const folds = await page.locator("[data-fold] [data-fold-value]").allInnerTexts();
  check(`${w}: description, knowledge and resources are folded and say what they hold`,
    folds.length === 3 && /500m CPU · 512Mi/.test(folds[2] ?? ""), JSON.stringify(folds));
  check(`${w}: the resource fields are not on show`, (await page.locator("#cpu").count()) === 0);
  check(`${w}: nothing is missing, so nothing is said`, (await page.locator("[data-notice]").count()) === 0);
  check(`${w}: the form fits the width`, (await horizontalOverflow(page)) <= 0);
  await shot(page, `first-agent-${w}`, "An empty Agents page: a name, template cards, the model chosen, the rest folded.");

  // A fold opens and can be changed.
  await page.click('[data-fold="resources"] button');
  check(`${w}: a folded row opens to its fields`, (await page.inputValue("#cpu")) === "500m");
  await page.click('[data-fold="resources"] button');

  // A refused create: the reason, the values kept, the button back.
  await page.fill("#name", "First One");
  await page.route(`${API}/agents`, (route) =>
    route.request().method() === "POST"
      ? route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ message: "the cluster said no" }) })
      : route.continue(),
  );
  await page.click('[data-action="create-agent"]');
  await page.waitForSelector("[data-create-error]", { timeout: 10000 });
  check(`${w}: a refused create shows a reason`, (await visibleText(page, "[data-create-error]")).trim().length > 0);
  check(`${w}: the name is still there`, (await page.inputValue("#name")) === "First One");
  check(`${w}: the button works again`, !(await page.isDisabled('[data-action="create-agent"]')));
  check(`${w}: and still says "Create agent"`, /Create agent/.test(await page.locator('[data-action="create-agent"]').innerText()));
  await page.unroute(`${API}/agents`);
  page.problems.length = 0; // the 500 above was asked for

  // A name and one button.
  await page.click('[data-action="create-agent"]');
  await page.waitForURL((url) => /^\/agents\/[^/]+/.test(url.pathname) && url.pathname !== "/agents/create", { timeout: 30000 });
  const id = pathOf(page).split("/")[2];
  const made = (await api(`/agents/${id}`, { token })).data;
  check(`${w}: the agent exists, with the model that was preselected`,
    made?.name === "First One" && made?.llmCredentialId === model.id, `${made?.name} ${made?.llmCredentialId === model.id}`);
  check(`${w}: on the template that was selected`, typeof made?.templateId === "string" && made.templateId.length > 0);
  await settle(page, 1000);
  page.problems.length = 0; // the agent page of a pod-less stack is not this script's subject

  // The full form: the same default and the same notices.
  await page.goto(`${ADMIN}/agents/create`);
  await page.waitForSelector("#name");
  await settle(page);
  check(`${w}: /agents/create preselects the model too`, /claude-sonnet-4-5/.test(await modelShown(page)));
  check(`${w}: no notice while everything is there`, (await page.locator("[data-notice]").count()) === 0);

  // Storage removed: said above the form, with the way to it. Not forbidden.
  for (const name of ["s3_bucket", "s3_endpoint", "s3_endpoint_agent", "aws_region", "aws_access_key_id", "aws_secret_access_key"]) {
    await api(`/settings/integrations/${name}`, { method: "DELETE", token });
  }
  await page.goto(`${ADMIN}/templates`);
  await settle(page);
  await page.goto(`${ADMIN}/agents/create`);
  await page.waitForSelector('[data-notice="storage"]', { timeout: 15000 });
  const notice = await visibleText(page, '[data-notice="storage"]');
  check(`${w}: missing storage is said above the form`, /Storage is not set up/.test(notice));
  check(`${w}: with the way to set it up`,
    (await page.locator('[data-notice="storage"] a').getAttribute("href")) === "/rancher");
  check(`${w}: and creating is not forbidden`, !(await page.isDisabled('[data-action="create-agent"]')));
  await shot(page, `agent-create-notice-${w}`, "The full form with storage missing: a notice above the fields, the model preselected.");

  // Two models, no Rancher: the earlier one.
  await sleep(1100);
  await addModel(token, { model: "claude-haiku-4-5", label: "second" });
  await page.reload();
  await page.waitForSelector("#name");
  await settle(page);
  check(`${w}: with two models and no Rancher, the earlier one is preselected`,
    /claude-sonnet-4-5/.test(await modelShown(page)), await modelShown(page));
  quiet(page, `${w} first agent`);
}

await close();
console.log(`\nsheet: ${writeSheet("RANCH-31 first-run setup")}`);
process.exit(summary() ? 0 : 1);
