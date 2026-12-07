// RANCH-40: what every page looks like while it loads and once it has.
//
//   PLAYWRIGHT_CORE=<dir> node specs/045-admin-fast-navigation/e2e/shots.mjs
//
// At 1440 px and at 390 px, with every API answer held for DELAY_MS (default
// 1500), each page is photographed twice: 400 ms after the click, which is
// the state a person sees while the server is thinking, and once everything
// has arrived. It asserts what the pictures are meant to show: no console
// error, no failed request, no page wider than its viewport.
//
// The pictures go to E2E_OUT/shots, never into the repository.
import { mkdirSync } from "node:fs";
import path from "node:path";
import {
  ADMIN,
  OUT,
  OWNER,
  PHONE,
  WIDE,
  close,
  delayApi,
  ensureOwner,
  launch,
  newPerson,
  seed,
  settle,
  signIn,
  sleep,
} from "./lib.mjs";

const DELAY_MS = Number(process.env.DELAY_MS ?? 1500);
const SHOTS = path.join(OUT, "shots");
mkdirSync(SHOTS, { recursive: true });

const name = (href) => href.replace(/^\//, "").replace(/[^a-z0-9]+/gi, "-").replace(/-+$/, "") || "root";

async function discover(page) {
  const read = (insideContent) =>
    page.evaluate((inside) => {
      const header = document.querySelector("header.h-11") ?? document.querySelector("header");
      const content = header?.nextElementSibling ?? null;
      return [...document.querySelectorAll('a[href^="/"]')]
        .filter((a) => (content?.contains(a) ?? false) === inside)
        .map((a) => new URL(a.href).pathname);
    }, insideContent);
  const menu = (await read(false)).filter((p) => p !== "/" && !p.startsWith("/login"));
  await page.goto(`${ADMIN}/settings`);
  await settle(page);
  const settings = (await read(true)).filter((p) => p.startsWith("/settings/"));
  return [...new Set([...menu, ...settings])];
}

const go = (page, href) =>
  page.evaluate((to) => {
    const router = document.querySelector("#__nuxt")?.__vue_app__?.config.globalProperties.$router;
    void router.push(to);
  }, href);

async function main() {
  const token = await ensureOwner();
  const made = await seed(token);
  await launch();

  const failures = [];
  let pictures = 0;
  // Read once, at the wide viewport: on a phone the menu is folded away and
  // its links are not on the page to be read.
  let destinations = null;

  for (const [label, viewport] of [
    ["1440", WIDE],
    ["390", PHONE],
  ]) {
    const page = await newPerson(viewport);
    await signIn(page, OWNER);
    destinations ??= [
      ...(await discover(page)),
      "/agents/create",
      "/templates/create",
      ...(made.userId ? [`/users/${made.userId}`, `/users/${made.userId}/edit`] : []),
      ...(made.llmId ? [`/llms/${made.llmId}/edit`] : []),
    ];
    await page.goto(`${ADMIN}/settings/auth`);
    await settle(page);
    await delayApi(page, DELAY_MS);

    for (const href of destinations) {
      await go(page, href);
      await sleep(400);
      await page.screenshot({ path: path.join(SHOTS, `${label}-${name(href)}-1-loading.png`) });
      await settle(page, 300);
      await page.screenshot({ path: path.join(SHOTS, `${label}-${name(href)}-2-loaded.png`) });
      pictures += 2;

      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      if (overflow > 1) failures.push(`${label} ${href}: ${overflow} px wider than the viewport`);
      for (const problem of page.problems.splice(0)) failures.push(`${label} ${href}: ${problem}`);
    }
    await page.context().close();
  }

  console.log(`${pictures} pictures in ${SHOTS}`);
  console.log(`${failures.length === 0 ? "PASS" : "FAIL"}: ${failures.length} problems`);
  for (const f of failures) console.log(`  ${f}`);
  await close();
  process.exit(failures.length === 0 ? 0 : 1);
}

main().catch(async (err) => {
  console.error(err);
  await close().catch(() => {});
  process.exit(2);
});
