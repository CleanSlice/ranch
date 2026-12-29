// A stored secret is write-only, for everybody, the Owner included
// (CLEAN-275; docs/agent-tools.md "## Secrets"), in the admin console.
//
//   node specs/032-agent-user-access/e2e/secrets.mjs
//   node specs/032-agent-user-access/e2e/secrets.mjs --only settings,llm,mcp,destination,agent
//
// The Owner plants synthetic canaries (`CANARY-275-<what>-<random>`) through
// the API: a model credential's key, a tool server's credential, the secret
// of each Settings page (Bridle, GitHub, Storage, Knowledge) and the address
// of the notification destination, whose last four characters are letters of
// their own (the hint the console used to show). Then, as the Owner and as an
// Admin, at 390 px and 1440 px:
//
//   - the page says Set, and the secret is in no rendered text, no input
//     value, no HTML, no Nuxt payload and no response body the page received
//   - a save that leaves the secret field empty keeps the stored value; a
//     typed value replaces it; Remove clears it. Proved in the database
//     (Prisma, a comparison: no value is printed), since no answer of the API
//     carries the value any more
//   - a field that is not a secret still shows its value
//   - the GitHub check runs on the server (POST /settings/github/check) and
//     its answer holds no token
//   - the Environment panel shows withheld entries as Withheld; the agent
//     Secrets tab and the channels form, where the stack has a store (they
//     live in the agent's S3 workspace: without a bucket they say "not run")
//
// Fails on any console error and any failed request not listed in EXPECTED.
// Puts back what it changed: what it created is deleted, a setting it wrote
// is removed, a setting that was there is written back. A secret that is
// already set on this stack is left alone and its page's changes skipped:
// it cannot be read to be put back.
//
// Screenshots go to SECRETS_SHOTS (default E2E_OUT/shots-275), full page, one
// per page, role and width. Prints no secret of this stack; the canaries are
// made up here.
//
// Needs: API :3333 (after seed.mjs), admin :3001. Where the stack has a
// store, the API must be started against the stand-in for Telegram
// (specs/055-agent-connections/e2e/telegramStandIn.mjs, the variable
// CHANNEL_CHECK_TELEGRAM_API): it asks Telegram about a bot token before it
// stores one. The set-up stops with that sentence when it was not.
import { randomBytes } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  ADMIN,
  ADMIN_USER,
  AGENTS,
  OUT,
  OWNER,
  WIDTHS,
  api,
  apiEnv,
  arg,
  botToken,
  check,
  done,
  launch,
  loginAs,
  needsStandIn,
  requireFromApi,
  section,
  sleep,
  until,
  watchedPage,
} from './lib.mjs';

const ONLY = typeof arg('only') === 'string' ? arg('only').split(',') : null;
const wants = (part) => !ONLY || ONLY.includes(part);
const SHOTS = resolve(process.env.SECRETS_SHOTS || resolve(OUT, 'shots-275'));
mkdirSync(SHOTS, { recursive: true });

process.env.DATABASE_URL = apiEnv.DATABASE_URL;
const { PrismaClient } = requireFromApi('@prisma/client');
const prisma = new PrismaClient();

/**
 * The local stack has no S3 bucket: the agent workspace routes answer 400.
 * The Owner's agent page asks for them (counts in the section list).
 */
const EXPECTED = [{ status: 400, url: /\/agents\/[^/]+\/(env|channels|files|secrets)(\?|\/|$)/ }];

// ---------------------------------------------------------------- canaries

/** Every value planted or typed in this run. All made up; none is real. */
const canaries = new Set();
const mint = (what) => {
  const value = `CANARY-275-${what}-${randomBytes(6).toString('hex')}`;
  canaries.add(value);
  return value;
};
/** Four letters, mixed case: the last characters of the destination address. */
const SUFFIX = (() => {
  const lower = 'abcdefghjkmnpqrstuvwxyz';
  const upper = lower.toUpperCase();
  const pick = (set) => set[randomBytes(1)[0] % set.length];
  return `${pick(lower)}${pick(upper)}${pick(lower + upper)}${pick(upper)}`;
})();
const suffixRe = new RegExp(`(?<![A-Za-z0-9])${SUFFIX}(?![A-Za-z0-9])`);
const short = (value) => `${value.slice(0, 20)}…`;
let destinationPlanted = false;

/** What of the canaries a text holds, by a short name. */
function found(text) {
  if (!text) return [];
  const out = [];
  for (const c of canaries) if (text.includes(c)) out.push(short(c));
  if (destinationPlanted && suffixRe.test(text)) out.push(`the destination's last four characters (${SUFFIX})`);
  return out;
}

/**
 * Records every response body the page receives (data and documents, not
 * scripts or styles), searched for the canaries. `settle()` waits for the
 * bodies still being read.
 */
function bodies(page) {
  const hits = [];
  const pending = new Set();
  let seen = 0;
  page.on('response', (res) => {
    const type = res.request().resourceType();
    if (['image', 'font', 'stylesheet', 'media', 'script'].includes(type)) return;
    const url = res.url();
    if (url.startsWith('data:') || /\/_nuxt\/|\/__nuxt|\.(js|mjs|css|map|svg|png|woff2?)(\?|$)/.test(url)) return;
    // An event stream never ends, so its body never arrives; what it says is
    // the agents' status, read by the leak sweep.
    if ((res.headers()['content-type'] ?? '').includes('event-stream')) return;
    const job = Promise.race([res.body(), sleep(5000).then(() => Buffer.alloc(0))])
      .then((buffer) => {
        seen += 1;
        for (const what of found(buffer.toString('utf8'))) hits.push(`${res.request().method()} ${new URL(url).pathname} → ${what}`);
      })
      .catch(() => undefined)
      .finally(() => pending.delete(job));
    pending.add(job);
  });
  return {
    hits,
    count: () => seen,
    async settle() {
      await Promise.all([...pending]);
    },
  };
}

/** Rendered text, input values, HTML and the Nuxt payload of the page now. */
async function pageText(page) {
  return page.evaluate(() => ({
    text: document.body?.innerText ?? '',
    values: [...document.querySelectorAll('input,textarea,select')].map((e) => e.value).join('\n'),
    html: document.documentElement.outerHTML,
    payload: JSON.stringify(window.__NUXT__ ?? null),
  }));
}

/** One check: nothing planted is on the page or in what it received. */
async function nothingShown(page, net, where) {
  await net.settle();
  const now = await pageText(page);
  const inPage = [
    ...found(now.text).map((w) => `text: ${w}`),
    ...found(now.values).map((w) => `input value: ${w}`),
    ...found(now.html).map((w) => `HTML: ${w}`),
    ...found(now.payload).map((w) => `Nuxt payload: ${w}`),
  ];
  check(inPage.length === 0, `${where}: no secret in the rendered text, an input value, the HTML or the Nuxt payload${inPage.length ? ` — ${inPage.join('; ')} (at ${new URL(page.url()).pathname})` : ''}`);
  check(net.hits.length === 0, `${where}: no secret in any of the ${net.count()} response bodies received so far${net.hits.length ? ` — ${net.hits.join('; ')}` : ''}`);
}

/** Visible, and inside the viewport across (not pushed off at 390 px). */
async function onScreen(page, locator) {
  if (!(await locator.isVisible().catch(() => false))) return false;
  const box = await locator.boundingBox();
  const width = page.viewportSize().width;
  return Boolean(box) && box.x >= 0 && box.x + box.width <= width + 1;
}
/**
 * No sideways scroll, and nothing cut off at the right edge: an element that
 * runs past the viewport inside a box that clips it (a card) does not make
 * the page scroll, it is just not there. A box that scrolls on purpose (a
 * code block, a table) is left alone.
 */
async function noSideScroll(page) {
  const out = await page.evaluate(() => {
    const width = window.innerWidth;
    const scrolls = (el) => {
      for (let p = el.parentElement; p; p = p.parentElement) {
        const x = getComputedStyle(p).overflowX;
        if (x === 'auto' || x === 'scroll') return true;
      }
      return false;
    };
    const past = [...document.querySelectorAll('body *')].filter((el) => {
      const box = el.getBoundingClientRect();
      return box.width > 0 && box.height > 0 && box.right > width + 1 && !scrolls(el);
    });
    return { page: document.documentElement.scrollWidth <= width + 1, past: past.slice(0, 3).map((el) => `${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : ''}`), n: past.length };
  });
  if (out.n) console.log(`  ..    ${out.n} element(s) run past the right edge: ${out.past.join(', ')}`);
  return out.page && out.n === 0;
}

const shots = [];
async function shot(page, name) {
  const file = resolve(SHOTS, `${name}.png`);
  await page.screenshot({ path: file, fullPage: true });
  shots.push(file);
}

// ------------------------------------------------------------------- store

const settingRow = (group, name) => prisma.setting.findUnique({ where: { group_name: { group, name } } });
/** Whether the database holds exactly `value` for a setting. Compares; prints nothing. */
const settingIs = async (group, name, value) => (await settingRow(group, name))?.value === value;
const settingEmpty = async (group, name) => !(await settingRow(group, name))?.value;
const asOwner = (path, options = {}) => api(path, { as: OWNER, ...options });

// ---------------------------------------------------------------- settings

/**
 * Each Settings page with a secret, and the plain field next to it with the
 * selector it is found by. `SettingForm` fields have the id `<group>.<name>`;
 * the knowledge page has its own form.
 */
const SETTINGS_PAGES = [
  { page: 'bridle', secrets: [['integrations', 'bridle_api_key']], plain: ['integrations', 'bridle_url', 'http://bridle.secrets-275.invalid'], plainField: '[id="integrations.bridle_url"]' },
  { page: 'github', secrets: [['integrations', 'github_pat']], plain: ['integrations', 'github_username', 'secrets-275-user'], plainField: '[id="integrations.github_username"]' },
  {
    page: 'storage',
    secrets: [
      ['integrations', 'aws_access_key_id'],
      ['integrations', 'aws_secret_access_key'],
    ],
    plain: ['integrations', 'aws_region', 'eu-secrets-275'],
    plainField: '[id="integrations.aws_region"]',
  },
  { page: 'knowledge', secrets: [['knowledge', 'api_key']], plain: ['knowledge', 'url', 'http://knowledge.secrets-275.invalid'], plainField: '#knowledge-url' },
];
/** What the touched settings looked like before the run, to put them back. */
const before = new Map();
const keyOf = (group, name) => `${group}.${name}`;

async function rememberSettings() {
  const rows = (await asOwner('/settings')).body ?? [];
  const touched = [...SETTINGS_PAGES.flatMap((p) => [...p.secrets, p.plain.slice(0, 2)]), ['knowledge', 'enabled']];
  for (const [group, name] of touched) {
    const row = rows.find((r) => r.group === group && r.name === name);
    before.set(keyOf(group, name), row ? { set: row.set === true, secret: row.secret === true, value: row.value, valueType: row.valueType } : null);
  }
}
async function putSettingsBack() {
  for (const [key, was] of before) {
    const [group, name] = key.split('.');
    if (was?.secret && was.set) continue; // never touched
    if (!was || was.secret || was.value == null) {
      await asOwner(`/settings/${group}/${name}`, { method: 'DELETE' });
      await prisma.setting.deleteMany({ where: { group, name } });
    } else {
      await asOwner(`/settings/${group}/${name}`, { method: 'PUT', body: { value: was.value, valueType: was.valueType ?? 'string' } });
    }
  }
}
/** A secret this stack already holds: its page's changes are skipped. */
const alreadySet = (group, name) => Boolean(before.get(keyOf(group, name))?.secret && before.get(keyOf(group, name))?.set);

async function plantSettings(spec) {
  const planted = {};
  for (const [group, name] of spec.secrets) {
    if (alreadySet(group, name)) continue;
    const value = mint(name);
    const res = await asOwner(`/settings/${group}/${name}`, { method: 'PUT', body: { value, valueType: 'string' } });
    if (res.status === 200) planted[keyOf(group, name)] = value;
  }
  const [group, name, value] = spec.plain;
  const was = before.get(keyOf(group, name));
  const shown = was && !was.secret && typeof was.value === 'string' && was.value ? was.value : value;
  if (shown === value) await asOwner(`/settings/${group}/${name}`, { method: 'PUT', body: { value, valueType: 'string' } });
  return { planted, plain: shown };
}

const secretInput = (page, group, name) => page.locator(`input[data-secret-field="${group}.${name}"]`);
/** The field's block: the label row with the state, the input row with Remove. */
const secretBlock = (page, group, name) => secretInput(page, group, name).locator('xpath=../..');

async function settingsPage(page, net, who, width, spec) {
  const tag = `settings/${spec.page}, ${who}, ${width} px`;
  const { planted, plain } = await plantSettings(spec);
  const skipped = spec.secrets.filter(([g, n]) => alreadySet(g, n)).map(([g, n]) => keyOf(g, n));
  if (skipped.length) console.log(`  skip  ${tag}: ${skipped.join(', ')} already set on this stack — it cannot be read back, so it is not changed`);

  await page.goto(`${ADMIN}/settings/${spec.page}`, { waitUntil: 'networkidle' });
  const [g0, n0] = spec.secrets[0];
  await secretInput(page, g0, n0).waitFor({ state: 'visible', timeout: 20000 });
  await sleep(300);

  for (const [group, name] of spec.secrets) {
    const input = secretInput(page, group, name);
    const state = secretBlock(page, group, name).locator('[data-secret-state]').first();
    check((await input.inputValue()) === '', `${tag}: ${group}.${name} — the field is empty, never filled`);
    if (planted[keyOf(group, name)] || alreadySet(group, name)) {
      check((await state.getAttribute('data-secret-state')) === 'set', `${tag}: ${group}.${name} — the indicator says Set`);
      check(await onScreen(page, state), `${tag}: ${group}.${name} — the indicator is on screen`);
      check(await onScreen(page, secretBlock(page, group, name).locator('[data-action="remove-secret"]').first()), `${tag}: ${group}.${name} — Remove is on screen`);
    }
  }
  const plainInput = page.locator(spec.plainField).first();
  check((await plainInput.inputValue()) === plain, `${tag}: ${spec.plain[0]}.${spec.plain[1]} is not a secret and shows its value`);
  check(await noSideScroll(page), `${tag}: no sideways scroll`);
  await shot(page, `settings-${spec.page}-${who.toLowerCase()}-${width}`);
  await nothingShown(page, net, tag);

  const [group, name] = spec.secrets.find(([g, n]) => planted[keyOf(g, n)]) ?? [];
  if (!group) return;
  const save = page.getByRole('button', { name: 'Save changes' }).first();
  const plainPath = `/settings/${spec.plain[0]}/${spec.plain[1]}`;

  // An empty secret field and a changed plain field: the plain one is
  // saved, the secret stays as it was.
  const edited = `${plain}-e${width}`;
  await plainInput.fill(edited);
  const plainSaved = page.waitForResponse((r) => r.url().includes(plainPath) && r.request().method() === 'PUT', { timeout: 15000 }).catch(() => null);
  await save.click();
  const plainRes = await plainSaved;
  check(plainRes?.status() === 200, `${tag}: Save with the secret left empty saves the plain field (PUT ${plainPath} ${plainRes?.status() ?? 'not sent'})`);
  await sleep(300);
  for (const [g, n] of spec.secrets) {
    if (!planted[keyOf(g, n)]) continue;
    check(await settingIs(g, n, planted[keyOf(g, n)]), `${tag}: ${g}.${n} — the empty field kept the stored value (database)`);
  }
  await asOwner(plainPath, { method: 'PUT', body: { value: plain, valueType: 'string' } });

  // A typed value replaces it, and the answer does not carry it.
  const next = mint(`${name}-new`);
  await secretInput(page, group, name).fill(next);
  const secretSaved = page.waitForResponse((r) => r.url().includes(`/settings/${group}/${name}`) && r.request().method() === 'PUT', { timeout: 15000 }).catch(() => null);
  await save.click();
  const secretRes = await secretSaved;
  check(secretRes?.status() === 200, `${tag}: a typed ${group}.${name} is saved (PUT ${secretRes?.status() ?? 'not sent'})`);
  check(await until(() => settingIs(group, name, next), { timeout: 5000 }), `${tag}: ${group}.${name} — the typed value replaced the stored one (database)`);
  check(
    await until(async () => (await secretInput(page, group, name).inputValue()) === '', { timeout: 5000 }),
    `${tag}: ${group}.${name} — the field is empty again after the save`,
  );
  const read = await asOwner(`/settings/${group}/${name}`);
  check(read.body?.set === true && read.body?.value == null && read.body?.secret === true, `${tag}: GET /settings/${group}/${name} answers { secret: true, set: true, value: null }`);

  // Remove clears it.
  const removed = page.waitForResponse((r) => r.url().includes(`/settings/${group}/${name}`) && r.request().method() === 'DELETE', { timeout: 15000 }).catch(() => null);
  await secretBlock(page, group, name).locator('[data-action="remove-secret"]').first().click();
  const removedRes = await removed;
  check(removedRes?.status() === 200, `${tag}: Remove sends DELETE /settings/${group}/${name} (${removedRes?.status() ?? 'not sent'})`);
  check(await until(() => settingEmpty(group, name), { timeout: 5000 }), `${tag}: ${group}.${name} — removed (database)`);
  check(
    await until(async () => (await secretBlock(page, group, name).locator('[data-secret-state]').first().getAttribute('data-secret-state')) === 'unset', { timeout: 5000 }),
    `${tag}: ${group}.${name} — the indicator says Not set`,
  );

  if (spec.page === 'github') {
    // The check runs on the server, with the token it holds.
    await asOwner('/settings/integrations/github_pat', { method: 'PUT', body: { value: mint('github_pat-check'), valueType: 'string' } });
    await page.reload({ waitUntil: 'networkidle' });
    const button = page.getByRole('button', { name: /Check GitHub status/ }).first();
    await button.waitFor({ state: 'visible', timeout: 15000 });
    const checked = page.waitForResponse((r) => r.url().includes('/settings/github/check') && r.request().method() === 'POST', { timeout: 30000 }).catch(() => null);
    await button.click();
    const res = await checked;
    const body = res ? await res.text().catch(() => '') : '';
    check(Boolean(res) && res.status() < 500, `${tag}: "Check GitHub status" asks the API: POST /settings/github/check (${res?.status() ?? 'not sent'})`);
    check(found(body).length === 0, `${tag}: the check's answer holds no token`);
    await sleep(500);
    await nothingShown(page, net, `${tag}, after the check`);
  }
}

// --------------------------------------------------------------------- LLM

const LLM_FIXTURE = { provider: 'claude', model: 'claude-haiku-4-5', label: 'secrets-275 (dummy key)', status: 'active', supportsChat: true, supportsEmbedding: false };
const llm = { id: null, key: null };
const dataOf = (json) => (json && typeof json === 'object' && 'data' in json ? json.data : json) ?? {};

async function llmPage(page, net, who, width) {
  const tag = `LLM edit, ${who}, ${width} px`;
  const input = page.locator('input[data-secret-field="apiKey"]');
  const open = async () => {
    await page.goto(`${ADMIN}/llms/${llm.id}/edit`, { waitUntil: 'networkidle' });
    await input.waitFor({ state: 'visible', timeout: 20000 });
    await sleep(300);
  };
  const submit = async () => {
    const saved = page.waitForResponse((r) => r.url().includes(`/llms/${llm.id}`) && r.request().method() === 'PUT', { timeout: 15000 }).catch(() => null);
    await page.locator('form button[type="submit"]').first().click();
    return saved;
  };
  await open();
  const state = page.locator('[data-secret-state]').first();
  check((await input.inputValue()) === '', `${tag}: the key field is empty, never filled`);
  check((await state.getAttribute('data-secret-state')) === 'set', `${tag}: the indicator says Set`);
  check(await onScreen(page, state), `${tag}: the indicator is on screen`);
  check(await noSideScroll(page), `${tag}: no sideways scroll`);
  await shot(page, `llm-edit-${who.toLowerCase()}-${width}`);
  await nothingShown(page, net, tag);

  // Only the label changes: the stored key stays.
  const label = `secrets-275 ${who} ${width}`;
  await page.locator('#label').fill(label);
  let res = await submit();
  const sent = res ? JSON.parse(res.request().postData() ?? '{}') : {};
  check(res?.status() === 200 && !sent.apiKey, `${tag}: Save with the key left empty sends no key (PUT ${res?.status() ?? 'not sent'})`);
  const row = await prisma.llmCredential.findUnique({ where: { id: llm.id } });
  check(row?.label === label && row?.apiKey === llm.key, `${tag}: the label changed and the stored key is still the one planted (database)`);
  await page.waitForURL((u) => u.pathname === '/llms', { timeout: 15000 }).catch(() => undefined);
  await nothingShown(page, net, `${tag}, the list after the save`);

  // A typed key replaces it.
  await open();
  const next = mint('llm-key-new');
  await input.fill(next);
  res = await submit();
  const data = dataOf(res ? await res.json().catch(() => ({})) : {});
  check(res?.status() === 200 && data.apiKeySet === true && !('apiKey' in data), `${tag}: a typed key is saved; the answer says apiKeySet: true and has no apiKey`);
  check((await prisma.llmCredential.findUnique({ where: { id: llm.id } }))?.apiKey === next, `${tag}: the stored key is the one typed (database)`);
  llm.key = next;
  await page.waitForURL((u) => u.pathname === '/llms', { timeout: 15000 }).catch(() => undefined);
  await input.waitFor({ state: 'detached', timeout: 15000 }).catch(() => undefined);
  await nothingShown(page, net, `${tag}, after the replace`);
}

// ------------------------------------------------------------- tool server

const mcp = { id: null, value: null };

async function mcpPage(page, net, who, width) {
  const tag = `tool server, ${who}, ${width} px`;
  const input = page.locator('input[data-secret-field="authValue"]');
  const open = async () => {
    await page.goto(`${ADMIN}/mcps/${mcp.id}`, { waitUntil: 'networkidle' });
    await input.waitFor({ state: 'visible', timeout: 20000 });
    await sleep(300);
  };
  const submit = async () => {
    const saved = page.waitForResponse((r) => r.url().includes(`/mcp-servers/${mcp.id}`) && r.request().method() === 'PATCH', { timeout: 15000 }).catch(() => null);
    await page.locator('form button[type="submit"]').first().click();
    return saved;
  };
  await open();
  const state = page.locator('[data-secret-state]').first();
  check((await input.inputValue()) === '', `${tag}: the credential field is empty, never filled`);
  check((await state.getAttribute('data-secret-state')) === 'set', `${tag}: the indicator says Set`);
  check(await onScreen(page, state), `${tag}: the indicator is on screen`);
  check(await onScreen(page, page.locator('[data-action="remove-secret"]').first()), `${tag}: "Remove credential" is on screen`);
  check(await noSideScroll(page), `${tag}: no sideways scroll`);
  await shot(page, `mcp-${who.toLowerCase()}-${width}`);
  await nothingShown(page, net, tag);

  // Only the description changes: the credential stays.
  const description = `secrets-275 ${who} ${width}`;
  await page.locator('#mcp-description').fill(description);
  let res = await submit();
  const sent = res ? JSON.parse(res.request().postData() ?? '{}') : {};
  check(res?.status() === 200 && sent.authValue === undefined, `${tag}: Save with the credential left empty sends no authValue (PATCH ${res?.status() ?? 'not sent'})`);
  let row = await prisma.mcpServer.findUnique({ where: { id: mcp.id } });
  check(row?.description === description && row?.authValue === mcp.value, `${tag}: the description changed and the stored credential is still the one planted (database)`);

  // A typed credential replaces it.
  await open();
  const next = mint('mcp-auth-new');
  await input.fill(next);
  res = await submit();
  const data = dataOf(res ? await res.json().catch(() => ({})) : {});
  check(res?.status() === 200 && data.authValueSet === true && !('authValue' in data), `${tag}: a typed credential is saved; the answer says authValueSet: true and has no authValue`);
  check((await prisma.mcpServer.findUnique({ where: { id: mcp.id } }))?.authValue === next, `${tag}: the stored credential is the one typed (database)`);
  mcp.value = next;
  // A saved form goes back to the list; until then it holds what was typed.
  // The address changes before the form is unmounted: wait for it to go.
  await page.waitForURL((u) => u.pathname === '/mcps', { timeout: 15000 }).catch(() => undefined);
  await input.waitFor({ state: 'detached', timeout: 15000 }).catch(() => undefined);
  await nothingShown(page, net, `${tag}, after the replace`);

  // Remove credential clears it.
  await open();
  await page.locator('[data-action="remove-secret"]').first().click();
  check(await page.locator('[data-secret-removal="pending"]').first().isVisible(), `${tag}: Remove credential says it is removed on save`);
  res = await submit();
  const removedSent = res ? JSON.parse(res.request().postData() ?? '{}') : {};
  const removed = dataOf(res ? await res.json().catch(() => ({})) : {});
  check(res?.status() === 200 && removedSent.authValue === null && removed.authValueSet === false, `${tag}: saved with authValue: null; the answer says authValueSet: false`);
  row = await prisma.mcpServer.findUnique({ where: { id: mcp.id } });
  check(!row?.authValue, `${tag}: the stored credential is gone (database)`);

  // Back as it was, for the next pass.
  mcp.value = mint('mcp-auth');
  await asOwner(`/mcp-servers/${mcp.id}`, { method: 'PATCH', body: { authValue: mcp.value } });
}

// ------------------------------------------------------------ destination

async function destinationPage(page, net, who, width) {
  const tag = `notification destination, ${who}, ${width} px`;
  await page.goto(`${ADMIN}/settings/notifications`, { waitUntil: 'networkidle' });
  await sleep(800);
  const state = page.locator('[data-secret-state]').first();
  if (await state.count()) {
    check((await state.getAttribute('data-secret-state')) === 'set', `${tag}: the indicator says Set`);
    check(await onScreen(page, state), `${tag}: the indicator is on screen`);
  } else {
    console.log(`  note  ${tag}: the page shows no secret indicator for this role`);
  }
  const field = page.locator('input[data-secret-field="webhookUrl"]');
  if (await field.count()) check((await field.first().inputValue()) === '', `${tag}: the address field is empty, never filled`);
  check(await noSideScroll(page), `${tag}: no sideways scroll`);
  await shot(page, `notifications-${who.toLowerCase()}-${width}`);
  await nothingShown(page, net, `${tag} (the address and its last four characters)`);
}

// ------------------------------------------------- agent: env, secrets, channels

const store = { secrets: null, channels: null, env: null };

async function agentPages(page, net, who, width) {
  const id = AGENTS.a.id;
  const tag = (tab) => `agent ${tab}, ${who}, ${width} px`;

  await page.goto(`${ADMIN}/agents/${id}?tab=env`, { waitUntil: 'networkidle' });
  await sleep(800);
  const entries = await page.locator('dd[data-env-name]').count();
  const withheld = await page.locator('[data-env-withheld]').count();
  if (store.env.status === 200 && store.env.entries) {
    check(withheld === store.env.withheld.length && withheld > 0, `${tag('environment')}: ${withheld} of ${entries} entries say Withheld, as the API withholds them`);
  } else {
    console.log(`  note  ${tag('environment')}: the panel has ${entries} entries (GET /agents/:id/env answered ${store.env.status} with ${store.env.entries}): Withheld is not exercised on this stack`);
  }
  check(await noSideScroll(page), `${tag('environment')}: no sideways scroll`);
  await shot(page, `agent-env-${who.toLowerCase()}-${width}`);
  await nothingShown(page, net, tag('environment'));

  if (store.secrets.status !== 200) {
    console.log(`  skip  ${tag('Secrets tab')}: not run — no store (GET /agents/:id/secrets answered ${store.secrets.status}: ${store.secrets.why})`);
  } else {
    await page.goto(`${ADMIN}/agents/${id}?tab=secrets`, { waitUntil: 'networkidle' });
    check(Boolean(await until(() => page.locator(`dt[data-secret-name="${store.secrets.name}"]`).isVisible(), { timeout: 15000 })), `${tag('Secrets tab')}: ${store.secrets.name} is listed`);
    check((await page.locator('[data-secret-state="set"]').count()) > 0, `${tag('Secrets tab')}: it says Set`);
    await shot(page, `agent-secrets-${who.toLowerCase()}-${width}`);
    await nothingShown(page, net, tag('Secrets tab'));
  }

  if (store.channels.status !== 200) {
    console.log(`  skip  ${tag('channels')}: not run — no store (GET /agents/:id/channels answered ${store.channels.status}: ${store.channels.why})`);
  } else {
    await page.goto(`${ADMIN}/agents/${id}?tab=channels`, { waitUntil: 'networkidle' });
    check(Boolean(await until(async () => (await page.locator('[data-secret-state="set"]').count()) > 0, { timeout: 15000 })), `${tag('channels')}: the bot token says Set`);
    await shot(page, `agent-channels-${who.toLowerCase()}-${width}`);
    await nothingShown(page, net, tag('channels'));
  }
}

// -------------------------------------------------------------------- run

/**
 * What a run that was killed left behind, found by its names: everything
 * this script writes says `secrets-275` or starts `CANARY-275-`.
 */
async function sweepLeftovers() {
  const llms = await prisma.llmCredential.findMany({ where: { label: { startsWith: 'secrets-275' } }, select: { id: true } });
  for (const { id } of llms) await asOwner(`/llms/${id}`, { method: 'DELETE' });
  const servers = await prisma.mcpServer.findMany({ where: { name: { startsWith: 'secrets-275-tools' } }, select: { id: true } });
  for (const { id } of servers) await asOwner(`/mcp-servers/${id}`, { method: 'DELETE' });
  const destinationRow = await prisma.agentEventDestination.findUnique({ where: { id: 'slack' } });
  if (destinationRow?.webhookUrl?.includes('/T0SECRETS/B0275/')) await asOwner('/agent-events/destination', { method: 'DELETE' });
  const settings = await prisma.setting.findMany({ where: { OR: [{ value: { startsWith: 'CANARY-275-' } }, { value: { contains: 'secrets-275' } }] }, select: { group: true, name: true } });
  for (const { group, name } of settings) await asOwner(`/settings/${group}/${name}`, { method: 'DELETE' });
  await prisma.setting.deleteMany({ where: { OR: [{ value: { startsWith: 'CANARY-275-' } }, { value: { contains: 'secrets-275' } }] } });
  const n = llms.length + servers.length + settings.length + (destinationRow?.webhookUrl?.includes('/T0SECRETS/B0275/') ? 1 : 0);
  if (n) console.log(`  ..    swept out ${n} leftovers of an earlier run`);
}

const destination = { plantedHere: false };
const browser = await launch();
try {
  section('Set-up, as the Owner through the API');
  await sweepLeftovers();
  await rememberSettings();
  {
    const key = mint('llm-key');
    const res = await asOwner('/llms', { method: 'POST', body: { ...LLM_FIXTURE, apiKey: key } });
    llm.id = res.body?.id ?? null;
    llm.key = key;
    check(Boolean(llm.id) && res.body?.apiKeySet === true && !('apiKey' in (res.body ?? {})), `a model credential with a made-up key (POST /llms ${res.status}); the answer says apiKeySet: true, no apiKey`);
  }
  {
    mcp.value = mint('mcp-auth');
    const res = await asOwner('/mcp-servers', {
      method: 'POST',
      body: { name: `secrets-275-tools-${randomBytes(2).toString('hex')}`, url: 'https://tools.secrets-275.invalid/mcp', transport: 'streamableHttp', authType: 'bearer', authValue: mcp.value, enabled: false },
    });
    mcp.id = res.body?.id ?? null;
    check(Boolean(mcp.id) && res.body?.authValueSet === true && !('authValue' in (res.body ?? {})), `a tool server with a made-up credential (POST /mcp-servers ${res.status}); the answer says authValueSet: true, no authValue`);
  }
  {
    const was = (await asOwner('/agent-events/destination')).body;
    if (was?.configured) {
      console.log('  skip  the notification destination is configured on this stack: it is not replaced (it cannot be put back)');
    } else {
      const value = mint('notify');
      destinationPlanted = true;
      const res = await asOwner('/agent-events/destination', { method: 'PUT', body: { kind: 'webhook', webhookUrl: `https://hooks.slack.com/services/T0SECRETS/B0275/${value}/${SUFFIX}` } });
      destination.plantedHere = res.status === 200;
      destinationPlanted = destination.plantedHere;
      check(destination.plantedHere && found(JSON.stringify(res.raw)).length === 0, `a notification destination with a made-up address (PUT ${res.status}); the answer holds neither the address nor its last four characters`);
    }
  }
  if (wants('settings')) {
    // The knowledge page refuses to save while the service is on with no
    // credentials picked; off, it saves.
    await asOwner('/settings/knowledge/enabled', { method: 'PUT', body: { value: false, valueType: 'json' } });
  }
  {
    const id = AGENTS.a.id;
    const why = (res) => String(res.body?.message ?? '').slice(0, 80);
    const env = await asOwner(`/agents/${id}/env`);
    const rows = Array.isArray(env.body) ? env.body : [];
    store.env = { status: env.status, entries: rows.length, withheld: rows.filter((r) => r.withheld).map((r) => r.name) };
    if (env.status === 200 && rows.length) {
      const leaked = rows.filter((r) => r.withheld && r.value != null).map((r) => r.name);
      check(leaked.length === 0, `GET /agents/:id/env: every withheld entry has value null${leaked.length ? ` — ${leaked.join(', ')}` : ''}`);
    }
    let secrets = await asOwner(`/agents/${id}/secrets`);
    if (secrets.status === 200) {
      const name = 'SECRETS_275';
      await asOwner(`/agents/${id}/secrets`, { method: 'PUT', body: { key: name, value: mint('agent-secret') } });
      secrets = await asOwner(`/agents/${id}/secrets`);
      store.secrets = { status: secrets.status, name };
    } else store.secrets = { status: secrets.status, why: why(secrets) };
    const channels = await asOwner(`/agents/${id}/channels`);
    store.channels = { status: channels.status, why: why(channels), before: channels.status === 200 ? channels.body : null };
    if (channels.status === 200) {
      const planted = await asOwner(`/agents/${id}/channels`, { method: 'PUT', body: { channels: [{ type: 'telegram', config: { botToken: botToken(mint('bot')) } }] } });
      needsStandIn(planted.raw?.code);
    }
  }

  for (const width of WIDTHS) {
    const height = width < 600 ? 844 : 900;
    for (const who of [OWNER, ADMIN_USER]) {
      section(`Admin console, ${width} px, as the ${who.role}`);
      const { context, page, problems } = await watchedPage(browser, { width, height, expected: EXPECTED });
      const net = bodies(page);
      try {
        await loginAs(page, who, ADMIN);
        if (wants('llm') && llm.id) await llmPage(page, net, who.role, width);
        if (wants('mcp') && mcp.id) await mcpPage(page, net, who.role, width);
        if (wants('settings')) for (const spec of SETTINGS_PAGES) await settingsPage(page, net, who.role, width, spec);
        if (wants('destination') && destination.plantedHere) await destinationPage(page, net, who.role, width);
        if (wants('agent')) await agentPages(page, net, who.role, width);
      } catch (e) {
        check(false, `the ${who.role} pass at ${width} px ran to its end: ${String(e?.message ?? e).split('\n')[0].slice(0, 200)}`);
      }
      await net.settle();
      check(problems.length === 0, `${who.role}, ${width} px: no console error, no failed request${problems.length ? ` — ${problems.slice(0, 6).join(' | ')}` : ''}`);
      await context.close();
    }
  }
} finally {
  section('Clean-up');
  if (llm.id) await asOwner(`/llms/${llm.id}`, { method: 'DELETE' });
  if (mcp.id) await asOwner(`/mcp-servers/${mcp.id}`, { method: 'DELETE' });
  if (destination.plantedHere) await asOwner('/agent-events/destination', { method: 'DELETE' });
  if (store.secrets?.name) await asOwner(`/agents/${AGENTS.a.id}/secrets`, { method: 'DELETE', body: { key: store.secrets.name } });
  if (store.channels?.status === 200) await asOwner(`/agents/${AGENTS.a.id}/channels`, { method: 'PUT', body: { channels: store.channels.before ?? [] } });
  await putSettingsBack();
  const leftovers = await prisma.setting.count({ where: { value: { startsWith: 'CANARY-275-' } } });
  check(leftovers === 0, `no planted value is left in the settings (${leftovers})`);
  await browser.close();
  await prisma.$disconnect();
  console.log(`\n  screenshots (${shots.length}):`);
  for (const file of shots) console.log(`    ${file}`);
}

done('secrets');
