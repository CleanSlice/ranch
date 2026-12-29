// What a template says about itself, and its card (RANCH-117, User Story 2;
// quickstart part 5).
//
//   node specs/052-first-impression/e2e/templates.mjs
//   node specs/052-first-impression/e2e/templates.mjs --only api|app|admin|looks
//
// Needs the scratch installation of specs/044-admin-first-run-setup/e2e (its
// README says how to start one) and the variables of its lib.mjs, plus
//
//   E2E_APP   the app console   (default http://localhost:3000)
//
// The accounts and the three templates are made up, and the templates are
// removed at the end. Storage has to answer at the address the API uses,
// because export and import read and write files.
import { createRequire } from "node:module";
import {
  ADMIN,
  ADMIN_USER,
  API,
  OWNER,
  WIDTHS,
  addModel,
  api,
  check,
  close,
  ensureAdmin,
  ensureOwner,
  horizontalOverflow,
  launch,
  login,
  newPerson,
  quiet,
  rancherStatus,
  setBundledStorage,
  settle,
  shot,
  signIn,
  summary,
} from "../../044-admin-first-run-setup/e2e/lib.mjs";

const APP = process.env.E2E_APP ?? "http://localhost:3000";
const at = process.argv.indexOf("--only");
const only = at > 0 ? process.argv[at + 1] : null;
const runs = (part) => !only || only === part;

const PERSON = { name: "Una User", email: "user@e2e.test", password: "e2e-user-pass-31" };
const USE_CASES = ["support", "research", "documents", "data", "marketing", "commerce", "website", "development", "testing", "general"];

const FULL = {
  name: "Docs Helper",
  description: "Answers questions from your documents and shows where the answer came from.",
  useCase: "documents",
  longDescription: "Reads the documents you give it.\n\nEvery answer names its source, so it can be checked.",
  needs: ["A knowledge base with your documents.", "A model that can use tools."],
  exampleQuestions: ["What does our leave policy say?", "Where is the price list?"],
};
const TEXTS = ["description", "useCase", "longDescription", "needs", "exampleQuestions"];
const LINE = { name: "Site Greeter", description: "Greets visitors and answers common questions." };
const BARE = { name: "Blank Start", description: "" };

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const textsOf = (template) => TEXTS.map((key) => template?.[key]);

// ── The installation ───────────────────────────────────────────────────

const owner = await ensureOwner();
await ensureAdmin(owner);
const admin = await login(ADMIN_USER);

async function must(what, pathname, options) {
  const res = await api(pathname, options);
  if (!res.ok) throw new Error(`${what}: ${res.status} ${JSON.stringify(res.raw)}`);
  return res.data;
}

async function ensurePerson() {
  const users = await must("users", "/users", { token: owner });
  const list = Array.isArray(users) ? users : (users.items ?? []);
  const found =
    list.find((u) => u.email === PERSON.email) ??
    (await must("user", "/users", { method: "POST", token: owner, body: { ...PERSON, role: "User" } }));
  const quota = await must("quota", `/users/${found.id}/agent-quota`, { token: owner });
  await must("set quota", `/users/${found.id}/agent-quota`, {
    method: "PUT",
    token: owner,
    body: { quota: 3, version: quota.version },
  });
  return login(PERSON);
}

const before = await rancherStatus(owner);
const model = before.hasLlm ? (await must("models", "/llms", { token: owner }))[0] : await addModel(owner);
if (!before.hasS3) await setBundledStorage(owner);
if (!before.template) await must("assistant's template", "/rancher/template", { method: "POST", token: owner });
if (!before.hasAdmin) await must("assistant", "/rancher/agent", { method: "POST", token: owner, body: { llmCredentialId: model.id } });
const assistant = await must("assistant", "/agents/admin/current", { token: owner });
const ASSISTANT_TEMPLATE = assistant.templateId;
const person = await ensurePerson();

const made = [];
async function make(texts, audience = "users") {
  const template = await must(`make ${texts.name}`, "/templates", {
    method: "POST",
    token: owner,
    body: { image: "ranch-runtime:e2e", audience, llmCredentialId: model.id, ...texts },
  });
  made.push(template.id);
  // An archive without a single agent file cannot be installed.
  await must("a file", `/templates/${template.id}/files/content?path=.agent/AGENT.md`, {
    method: "PUT",
    token: owner,
    body: { content: "You help people.\n" },
  });
  return template;
}
const template = (id, token = owner) => must("template", `/templates/${id}`, { token });
const offer = (token) => must("offer", "/me/agent-offer", { token });

/** An archive's `agent.yaml`, changed or not, sent back as a new file. */
async function download(id) {
  const res = await fetch(`${API}/templates/${id}/download`, {
    headers: { authorization: `Bearer ${owner}` },
  });
  if (!res.ok) throw new Error(`download: ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}
async function install(archive) {
  const form = new FormData();
  form.append("archive", new Blob([archive], { type: "application/zip" }), "template.zip");
  form.append("audience", "users");
  const res = await fetch(`${API}/templates/install`, {
    method: "POST",
    headers: { authorization: `Bearer ${owner}` },
    body: form,
  });
  return { status: res.status, ...(await res.json()) };
}

for (const old of await must("templates", "/templates", { token: owner })) {
  if ([FULL.name, LINE.name, BARE.name].some((name) => old.name.startsWith(name))) {
    await api(`/templates/${old.id}`, { method: "DELETE", token: owner });
  }
}
const full = await make(FULL);
const line = await make(LINE);
const bare = await make(BARE);

// ── The API ────────────────────────────────────────────────────────────

if (runs("api")) {
  console.log("\nAPI");
  check("a template keeps its texts", same(textsOf(await template(full.id)), textsOf(FULL)));

  const card = (await offer(person)).templates.find((t) => t.id === full.id);
  check("the card has 13 fields and the texts", Object.keys(card).length === 13 && same(textsOf(card), textsOf(FULL)), Object.keys(card).join());
  check("the card says official", card.official === true);

  for (const [who, token] of [["a User", person], ["an Admin", admin], ["the Owner", owner]]) {
    const { templates } = await offer(token);
    check(`${who}: the assistant's own template is not offered`, templates.length > 0 && !templates.some((t) => t.id === ASSISTANT_TEMPLATE));
    const refused = await api("/me/agents", { method: "POST", token, body: { templateId: ASSISTANT_TEMPLATE, name: "Second Assistant" } });
    const unknown = await api("/me/agents", { method: "POST", token, body: { templateId: "no-such-template", name: "Second Assistant" } });
    check(`${who}: an agent from it is refused like an unknown template`, refused.status === 404 && refused.status === unknown.status && refused.raw?.message === unknown.raw?.message, `${refused.status} ${refused.raw?.message ?? ""}`);
  }
  const rows = await must("templates", "/templates", { token: owner });
  const own = rows.find((t) => t.id === ASSISTANT_TEMPLATE);
  check("an operator still sees it, marked", own?.assistantOwn === true && own.official === false);

  const put = (body, token = owner) => api(`/templates/${full.id}`, { method: "PUT", token, body });
  await put({ name: "Docs Helper" });
  check("saving another field keeps the texts", same(textsOf(await template(full.id)), textsOf(FULL)));
  await put({ useCase: null, longDescription: "", needs: [], description: "" });
  check("null, an empty text and an empty list clear", same(textsOf(await template(full.id)), ["", null, "", [], FULL.exampleQuestions]));
  for (const [what, body] of [
    ["an unknown use case", { useCase: "sales" }],
    ["2001 characters", { longDescription: "a".repeat(2001) }],
    ["a seventh need", { needs: Array(7).fill("One thing.") }],
    ["a need of 201 characters", { needs: ["a".repeat(201)] }],
    ["a blank need", { needs: ["  "] }],
    ["a character the database cannot store", { longDescription: "a\u0000b" }],
    ["a need of 101 emoji, 202 characters,", { needs: ["🐎".repeat(101)] }],
  ]) {
    const res = await put(body);
    check(`${what} is refused`, res.status === 400, String(res.status));
  }
  check("an Admin who did not make it may not write it", [403, 404].includes((await put({ useCase: "data" }, admin)).status));
  const cleared = await put({ needs: ["🐎".repeat(100)], exampleQuestions: null });
  check("100 emoji fit, and null clears the questions", cleared.ok && same(textsOf(await template(full.id)).slice(3), [["🐎".repeat(100)], []]), String(cleared.status));

  // Indented, longer than a line of a file, and with spaces at its end.
  const hard = { ...FULL, longDescription: "Steps:\n    " + "one long indented line ".repeat(8) + "\n\n  - two  " };
  await put(hard);
  const archive = await download(full.id);
  await api(`/templates/${full.id}`, { method: "DELETE", token: owner });
  const back = await install(archive);
  made.push(back.data?.template?.id ?? back.data?.templateId ?? full.id);
  const returned = (await must("templates", "/templates", { token: owner })).find((t) => t.name === FULL.name);
  check("export, delete, import brings the texts back", same(textsOf(returned), textsOf(hard)), `${back.status} ${JSON.stringify(back.data?.warnings ?? back.message ?? "")}`);

  await put({ ...FULL });

  const fromApi = createRequire(new URL("../../../api/package.json", import.meta.url));
  const JSZip = fromApi("jszip");
  const zip = await JSZip.loadAsync(archive);
  const yaml = Object.keys(zip.files).find((file) => /(^|\/)agent\.ya?ml$/.test(file));
  const text = await zip.file(yaml).async("string");
  const YAML = fromApi("yaml");
  const manifest = YAML.parse(text);
  const variant = async (change) => {
    const copy = structuredClone(manifest);
    change(copy.metadata);
    zip.file(yaml, YAML.stringify(copy));
    return install(await zip.generateAsync({ type: "nodebuffer" }));
  };
  const oldFile = await variant((m) => {
    m.id = "blank-start-old";
    m.name = "Blank Start old file";
    for (const key of ["useCase", "longDescription", "needs", "exampleQuestions"]) delete m[key];
  });
  made.push("blank-start-old");
  const older = await api("/templates/blank-start-old", { token: owner });
  check("a file from before the change installs with the fields empty", older.ok && same(textsOf(older.data).slice(1), [null, "", [], []]), `${oldFile.status} ${JSON.stringify(oldFile.message ?? "")}`);
  const odd = await variant((m) => {
    m.id = "blank-start-odd";
    m.name = "Blank Start odd file";
    m.useCase = "sales";
    m.needs = "not a list";
  });
  made.push("blank-start-odd");
  const oddOne = await api("/templates/blank-start-odd", { token: owner });
  check("a value the API cannot take is left out with a warning", oddOne.ok && oddOne.data.useCase === null && oddOne.data.longDescription === hard.longDescription && JSON.stringify(odd.data?.warnings ?? []).includes("metadata.useCase"), JSON.stringify(odd.data?.warnings ?? odd.message));
}

// ── The browser ────────────────────────────────────────────────────────

/** What a card must never show (FR-018): a size, a count or a zero. */
const FORBIDDEN = /\b0\b|\bcpu\b|vcpu|\bG(i)?B\b|\bMi?B\b|processor|memory|no description/i;
const covers = {};

async function signInToApp(page, account) {
  await page.goto(APP + "/login");
  await settle(page, 0);
  await page.fill("#auth-email", account.email);
  await page.fill("#auth-password", account.password);
  await page.press("#auth-password", "Enter");
  await page.waitForURL((url) => !url.pathname.includes("/login"), { timeout: 15000 });
}

const pickOf = (page, id) => page.locator('button[data-template-id="' + id + '"]');
const coverOf = (page, id) => pickOf(page, id).locator("[data-template-cover]").getAttribute("data-template-cover");

/** The part both consoles share: the cards, Details, and picking from there. */
async function choosing(page, where, name, picked) {
  await pickOf(page, full.id).waitFor();
  await settle(page);
  for (const t of [full, line, bare]) {
    const text = await pickOf(page, t.id).innerText();
    check(where + ": the card of " + t.name + " says its name and nothing empty", text.includes(t.name) && !FORBIDDEN.test(text), JSON.stringify(text));
  }
  check(where + ": the assistant's own template is no choice", (await pickOf(page, ASSISTANT_TEMPLATE).count()) === 0);
  check(where + ": no sideways scroll", (await horizontalOverflow(page)) <= 0);

  const cover = await coverOf(page, full.id);
  covers[full.id] ??= cover;
  check(where + ": one cover everywhere", cover === covers[full.id], cover);

  await page.fill(name, "Shift Helper");
  const open = page.getByRole("button", { name: "Details: " + FULL.name });
  await open.click();
  const sheet = page.locator("[data-template-details]");
  await sheet.waitFor();
  const text = await sheet.innerText();
  const order = [FULL.name, FULL.description, "Documents", "What it does", "Every answer names its source", "What it needs", FULL.needs[1], "Use this template", "Example questions", FULL.exampleQuestions[0], "Size"].map((part) => text.indexOf(part));
  check(where + ": Details say everything in order", order.every((place, n) => place >= 0 && (n === 0 || place > order[n - 1])), order.join());
  check(where + ": Details count nothing that is not there", !/\b0\b|What is inside/.test(text));
  await settle(page, 400);
  await shot(page, "details-" + where.replaceAll(" ", "-"));
  await page.keyboard.press("Escape");
  await sheet.waitFor({ state: "detached" });
  check(where + ": closing keeps the typed name", (await page.inputValue(name)) === "Shift Helper");
  check(where + ": the focus is back on Details", await open.evaluate((el) => el === document.activeElement));

  await page.getByRole("button", { name: "Details: " + LINE.name }).click();
  await page.locator("[data-template-use]").click();
  await sheet.waitFor({ state: "detached" });
  check(where + ": Use this template picks it", (await pickOf(page, line.id).getAttribute(picked)) === "true" && (await pickOf(page, full.id).getAttribute(picked)) === "false");
  check(where + ": and keeps the typed name", (await page.inputValue(name)) === "Shift Helper");
  await shot(page, "choosing-" + where.replaceAll(" ", "-"));
}

async function appPart(width, viewport) {
  const page = await newPerson(viewport, { dark: true });
  await signInToApp(page, PERSON);
  await page.goto(APP + "/agents/create");
  await choosing(page, "app " + width, "#create-name-input", "aria-pressed");
  await page.reload();
  await pickOf(page, full.id).waitFor();
  check("app " + width + ": the same cover after a reload", (await coverOf(page, full.id)) === covers[full.id]);
  quiet(page, "app " + width);

  const boss = await newPerson(viewport, { dark: true });
  await signInToApp(boss, OWNER);
  await boss.goto(APP + "/agents/" + assistant.id);
  await settle(boss);
  // In the configuration, or on the launch screen while the agent has not
  // started: a scratch installation runs no real agents.
  const name = boss.locator('dd[title="' + ASSISTANT_TEMPLATE + '"]:visible');
  if (!(await name.count())) await boss.locator("[data-config-toggle]").click();
  await name.first().waitFor();
  check("app " + width + ": the assistant's template has a name, not an id", (await name.first().innerText()) === "Ranch assistant", await name.first().innerText());
  quiet(boss, "app " + width + ", the assistant's page");
}

async function adminPart(width, viewport) {
  const page = await newPerson(viewport);
  await signIn(page, OWNER);
  await page.goto(ADMIN + "/agents/create");
  await choosing(page, "admin " + width, "#name", "aria-checked");
  const chosen = page.locator("[data-template-chosen]");
  check("admin " + width + ": the heading names the chosen template", (await chosen.innerText()).includes(LINE.name));
  await pickOf(page, line.id).focus();
  await page.keyboard.press("ArrowLeft");
  const focused = page.locator("[data-template-card]:focus");
  check("admin " + width + ": an arrow moves the choice and the focus", (await focused.getAttribute("aria-checked")) === "true" && (await focused.getAttribute("data-template-id")) !== line.id);
  await page.fill("#name", "");
  await page.getByRole("button", { name: /^create agent/i }).click();
  await settle(page, 400);
  const refused = await page.locator("#name").evaluate((el) => ({ focused: el === document.activeElement, top: el.getBoundingClientRect().top }));
  check("admin " + width + ": a refused form shows the field to fill", refused.focused && refused.top >= 0 && refused.top < viewport.height, JSON.stringify(refused));

  await page.goto(ADMIN + "/templates");
  const cards = page.locator("[data-template-cover]");
  await cards.first().waitFor();
  await settle(page);
  check("admin " + width + ": the list draws a cover for every template", (await cards.count()) >= 4);
  const list = await page.locator("main").innerText();
  check("admin " + width + ": the list shows no zero and no empty line", !/\b0 (skills|MCP)|No description/i.test(list));
  check("admin " + width + ": no sideways scroll in the list", (await horizontalOverflow(page)) <= 0);
  await shot(page, "list-admin-" + width);

  await page.goto(ADMIN + "/templates/" + full.id + "/edit");
  await page.locator("#name").waitFor();
  await settle(page);
  const live = page.locator("[data-template-face]");
  check("admin " + width + ": the form's live card has the template's cover", (await live.locator("[data-template-cover]").getAttribute("data-template-cover")) === covers[full.id]);
  const tile = (useCase) => page.locator('[data-template-cover-choice] label', { has: page.locator('input[value="' + useCase + '"]') });
  const tiles = page.locator("[data-template-cover-choice] input");
  check("admin " + width + ": ten covers to pick from, the saved one is chosen", (await tiles.count()) === 10 && (await tile("documents").locator("input").isChecked()));
  check("admin " + width + ": a tile is the cover the template would have", (await tile("testing").locator("[data-template-cover]").getAttribute("data-template-cover")) === covers[full.id]);
  await tile("commerce").click();
  check("admin " + width + ": the live card follows the picked cover", (await live.locator("[data-template-use-case]").innerText()) === "Commerce");
  await page.keyboard.press("ArrowRight");
  check("admin " + width + ": an arrow picks the next cover", (await tile("website").locator("input").isChecked()) && (await live.locator("[data-template-use-case]").innerText()) === "Website");
  await shot(page, "covers-admin-" + width);
  await page.fill("#description", "Answers from your documents.");
  check("admin " + width + ": the live card follows the typing", (await live.innerText()).includes("Answers from your documents."));
  await page.fill("#needs", Array(7).fill("One thing.").join("\n"));
  await page.getByRole("button", { name: /^save/i }).click();
  check("admin " + width + ": a seventh need is refused by the form", (await page.locator("form").innerText()).includes("At most 6 needs, one per line"));
  await page.fill("#needs", FULL.needs.join("\n"));
  await shot(page, "edit-admin-" + width);
  await page.getByRole("button", { name: /^save/i }).click();
  await page.waitForURL((url) => !url.pathname.endsWith("/edit"));
  const saved = await template(full.id);
  check("admin " + width + ": saving the cover and one text keeps the others", same(textsOf(saved), textsOf({ ...FULL, description: "Answers from your documents.", useCase: "website" })), JSON.stringify(textsOf(saved)));
  await settle(page);
  const about = await page.locator("main").innerText();
  check("admin " + width + ": the template's page has its texts", about.includes("About") && about.includes("Every answer names its source") && about.includes(FULL.needs[0]));
  await shot(page, "page-admin-" + width);
  await api("/templates/" + full.id, { method: "PUT", token: owner, body: { description: FULL.description, useCase: FULL.useCase } });

  const create = async (name, useCase) => {
    await page.fill("#name", name);
    if (useCase) await tile(useCase).click();
    await shot(page, "create-admin-" + width);
    await page.getByRole("button", { name: "Create template" }).click();
    await page.waitForURL((url) => url.pathname.startsWith("/templates/") && !url.pathname.endsWith("/create"));
    const created = await template(new URL(page.url()).pathname.split("/").pop());
    made.push(created.id);
    return created.useCase;
  };
  await page.goto(ADMIN + "/templates/create");
  await page.locator("#name").waitFor();
  await settle(page);
  check("admin " + width + ": a new template starts without a use case", (await page.locator("[data-template-cover-choice] input:checked").count()) === 0 && (await live.locator("[data-template-use-case]").count()) === 0);
  check("admin " + width + ": no sideways scroll in the form", (await horizontalOverflow(page)) <= 0);
  check("admin " + width + ": and is saved without one", (await create("Plain Helper " + width)) === null);
  await page.goto(ADMIN + "/templates/create");
  await page.locator("#name").waitFor();
  check("admin " + width + ": the picked cover is saved with a new template", (await create("Shop Helper " + width, "commerce")) === "commerce");

  quiet(page, "admin " + width);
}

// After both widths: the copy would show up among their choices.
async function duplicatePart() {
  const page = await newPerson(WIDTHS[0][1]);
  await signIn(page, OWNER);
  // An imported template has no model: a file never carries one.
  await must("model", "/templates/" + full.id, { method: "PUT", token: owner, body: { llmCredentialId: model.id } });
  await must("limit", "/templates/" + full.id + "/tools", { method: "PUT", token: owner, body: { toolNames: ["query_knowledge"] } });
  await page.goto(ADMIN + "/templates/" + full.id);
  await settle(page);
  await page.locator("main").getByRole("button", { name: /more|actions/i }).first().click();
  await page.getByRole("menuitem", { name: "Duplicate" }).click();
  await page.getByRole("button", { name: "Duplicate", exact: true }).click();
  await page.waitForURL((url) => url.pathname.startsWith("/templates/") && !url.pathname.endsWith(full.id));
  const copy = await template(new URL(page.url()).pathname.split("/").pop());
  made.push(copy.id);
  check("admin: a duplicate has the texts, the model and the tool limit", same(textsOf(copy), textsOf(FULL)) && copy.llmCredentialId === model.id && same(copy.toolAllowlist, ["query_knowledge"]), JSON.stringify([copy.llmCredentialId, copy.toolAllowlist]));
  check("admin: a duplicate is private", copy.audience === "private", copy.audience);
  await must("limit", "/templates/" + full.id + "/tools", { method: "PUT", token: owner, body: { toolNames: null } });

  await page.goto(ADMIN + "/templates/" + ASSISTANT_TEMPLATE);
  await settle(page);
  check("admin: no Spawn agent for the assistant's own template", (await page.getByText("Spawn agent").count()) === 0);
  quiet(page, "admin, a duplicate");
}

/** The lowest contrast of a card's texts with what is painted behind them. */
function lowestContrast() {
  const canvas = Object.assign(document.createElement("canvas"), { width: 1, height: 1 }).getContext("2d", { willReadFrequently: true });
  const rgba = (color) => {
    canvas.clearRect(0, 0, 1, 1);
    canvas.fillStyle = color;
    canvas.fillRect(0, 0, 1, 1);
    const [r, g, b, a] = canvas.getImageData(0, 0, 1, 1).data;
    return [r, g, b, a / 255];
  };
  const light = ([r, g, b]) => [r, g, b].map((v) => v / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((sum, v, n) => sum + v * [0.2126, 0.7152, 0.0722][n], 0);
  const behind = (el) => {
    for (let at = el; at; at = at.parentElement) {
      const color = rgba(getComputedStyle(at).backgroundColor);
      if (color[3] > 0.99) return color;
    }
    return [255, 255, 255, 1];
  };
  let lowest = { ratio: 99 };
  for (const el of document.querySelectorAll("[data-template-face] span")) {
    const own = [...el.childNodes].some((node) => node.nodeType === 3 && node.textContent.trim());
    if (!own) continue;
    const [a, b] = [light(rgba(getComputedStyle(el).color)), light(behind(el))].sort((x, y) => y - x);
    const ratio = (a + 0.05) / (b + 0.05);
    if (ratio < lowest.ratio) lowest = { ratio, text: el.textContent.trim().slice(0, 30) };
  }
  return lowest;
}

async function looksPart() {
  const ten = [];
  for (const useCase of USE_CASES) ten.push(await make({ ...LINE, name: LINE.name + " " + useCase, useCase }));
  const looks = async (where, page) => {
    await pickOf(page, ten[9].id).waitFor();
    await settle(page);
    const lowest = await page.evaluate(lowestContrast);
    check(where + ": every text of the cards has a contrast of 4.5", lowest.ratio >= 4.5 && lowest.ratio < 99, lowest.ratio.toFixed(2) + " " + lowest.text);
    const labels = await page.locator("[data-template-face] [data-template-use-case]").allInnerTexts();
    check(where + ": ten use cases have a label", new Set(labels).size === 10, labels.join());
    await shot(page, "looks-" + where.replaceAll(" ", "-"));
  };
  await Promise.all([
    (async () => {
      const page = await newPerson(WIDTHS[0][1], { dark: true });
      await signInToApp(page, PERSON);
      await page.goto(APP + "/agents/create");
      await looks("app", page);
      await page.setViewportSize(WIDTHS[1][1]);
      await page.goto(APP + "/ru/agents/create");
      await looks("app in Russian 390", page);
    })(),
    ...[false, true].map(async (dark) => {
      const page = await newPerson(WIDTHS[0][1], { dark });
      await signIn(page, OWNER);
      await page.goto(ADMIN + "/agents/create");
      await looks(dark ? "admin dark" : "admin light", page);
    }),
  ]);
}

const guarded = (what, run) => run.catch((error) => check(what + " ran to the end", false, error.message.split("\n")[0]));
if (["app", "admin", "looks"].some(runs)) {
  await launch();
  const jobs = [];
  if (runs("app")) for (const [width, viewport] of WIDTHS) jobs.push(guarded("app " + width, appPart(width, viewport)));
  await Promise.all(jobs);
  // One after the other: both widths write to the same template.
  if (runs("admin")) {
    for (const [width, viewport] of WIDTHS) await guarded("admin " + width, adminPart(width, viewport));
    await guarded("admin, a duplicate", duplicatePart());
  }
  if (runs("looks")) await guarded("looks", looksPart());
}

// ── Clean up ───────────────────────────────────────────────────────────

for (const id of new Set(made)) await api(`/templates/${id}`, { method: "DELETE", token: owner });
const leftovers = (await must("templates", "/templates", { token: owner })).filter((t) => t.id !== ASSISTANT_TEMPLATE);
for (const t of leftovers.filter((t) => t.name === FULL.name)) await api(`/templates/${t.id}`, { method: "DELETE", token: owner });
await close();
process.exit(summary() ? 0 : 1);
