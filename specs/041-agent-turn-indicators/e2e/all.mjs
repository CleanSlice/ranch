// CLEAN-285: every browser check, and one page with all the pictures.
//
//   node specs/041-agent-turn-indicators/e2e/all.mjs [--only draft,turn] [--skip-slow] [--sheet]
//
// Runs the story scripts one after another on the local stack (README of the
// 035 evidence; `scriptedRuntime.mjs` of this folder for the agents), stops
// at the first that fails and names it, and then lays the screenshots out on
// one page, `index.html` in E2E_OUT: grouped by story, each state at phone
// and desktop width side by side, the film strips as rows of frames.
//
//   --only   a comma-separated list of scripts to run
//   --sheet  build the page from the pictures that are already there
//
// The page is what goes with a pull request: the feature seen working, state
// by state. Nothing here goes into the repository.
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.resolve(process.env.E2E_OUT ?? path.join(tmpdir(), "ranch-041-e2e"));

const arg = (name) => {
  const i = process.argv.indexOf(`--${name}`);
  if (i === -1) return undefined;
  const next = process.argv[i + 1];
  return next === undefined || next.startsWith("--") ? true : next;
};

/** In the order a person meets them. */
const SCRIPTS = [
  { name: "draft", story: "us3", title: "The message box keeps what was typed" },
  { name: "turn", story: "us1", title: "What the open agent is doing with a message" },
  { name: "alert", story: "us2", title: "A lost message or a request cannot be missed" },
  { name: "fleet", story: "us4", title: "The list: who works, who has answered" },
  { name: "fleet-many", story: "us4", title: "The list: several agents at work at once" },
  { name: "orbit", story: "us5", title: "The orbit map: the fleet at work" },
  { name: "a2a", story: "us6", title: "One agent asks another" },
  { name: "fit", story: "fit", title: "The header status line fits its room" },
  { name: "calm", story: "us7", title: "Quiet with the agent; motion can be paused" },
  { name: "tab", story: "us8", title: "The browser tab says the agent is done" },
];

const only = typeof arg("only") === "string" ? String(arg("only")).split(",") : null;
const sheetOnly = arg("sheet") === true;
const passOn = arg("skip-slow") === true ? ["--skip-slow"] : [];

if (!sheetOnly) {
  const seed = spawnSync(process.execPath, [path.join(HERE, "seed.mjs")], { stdio: "inherit" });
  if (seed.status !== 0) {
    console.error("the seed failed");
    process.exit(1);
  }
  for (const script of SCRIPTS) {
    if (only && !only.includes(script.name)) continue;
    console.log(`\n── ${script.name}: ${script.title}`);
    const extra = script.name === "alert" ? passOn : [];
    const run = spawnSync(process.execPath, [path.join(HERE, `${script.name}.mjs`), ...extra], {
      stdio: "inherit",
    });
    if (run.status !== 0) {
      console.error(`\n${script.name}.mjs failed: nothing after it was run`);
      process.exit(1);
    }
  }
}

// ── The page ──────────────────────────────────────────────────────────

const shotsFile = path.join(OUT, "shots.json");
if (!existsSync(shotsFile)) {
  console.error(`no pictures in ${OUT}`);
  process.exit(1);
}
const shots = JSON.parse(readFileSync(shotsFile, "utf8"));

const esc = (text) =>
  String(text).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

/** state -> { note, widths: { 390: file, 1440: file } }, in the order taken. */
function statesOf(story) {
  const states = new Map();
  for (const entry of shots) {
    if (entry.story !== story) continue;
    const known = states.get(entry.state) ?? { note: entry.note, widths: {} };
    known.widths[entry.width] = entry.file;
    if (entry.note) known.note = entry.note;
    states.set(entry.state, known);
  }
  return states;
}

const sections = SCRIPTS.map((script) => {
  const states = statesOf(script.story);
  if (!states.size) return "";
  const film = [];
  const stills = [];
  for (const [state, info] of states) (/-film-\d+$/.test(state) ? film : stills).push([state, info]);

  const cards = stills
    .map(([state, info]) => {
      const cells = Object.keys(info.widths)
        .map(Number)
        .sort((a, b) => b - a)
        .map(
          (width) =>
            `<figure class="w${width < 700 ? "phone" : "wide"}"><a href="shots/${esc(info.widths[width])}"><img loading="lazy" src="shots/${esc(info.widths[width])}" alt="${esc(state)} at ${width}px"></a><figcaption>${width}px</figcaption></figure>`,
        )
        .join("");
      return `<article><h3>${esc(state)}</h3><p>${esc(info.note ?? "")}</p><div class="pair">${cells}</div></article>`;
    })
    .join("\n");

  const strip = film.length
    ? `<article><h3>one whole run, frame by frame</h3><div class="film">${film
        .map(([state, info]) => {
          const file = info.widths[1440] ?? Object.values(info.widths)[0];
          return `<a href="shots/${esc(file)}"><img loading="lazy" src="shots/${esc(file)}" alt="${esc(state)}"></a>`;
        })
        .join("")}</div></article>`
    : "";

  return `<section><h2>${esc(script.title)}</h2>${cards}${strip}</section>`;
}).join("\n");

const html = `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>CLEAN-285: agent turn indicators, seen working</title>
<style>
  :root { color-scheme: dark; }
  body { margin: 0; padding: 24px 20px 60px; background: #0c0910; color: #f5f1f6; font: 14px/1.5 system-ui, sans-serif; }
  h1 { font-size: 20px; margin: 0 0 4px; }
  h2 { font-size: 16px; margin: 40px 0 8px; padding-top: 16px; border-top: 1px solid rgba(255,255,255,.12); color: #f5a16b; }
  h3 { font: 500 12px/1.4 ui-monospace, monospace; margin: 22px 0 2px; color: #c9a1e4; }
  p { margin: 0 0 8px; color: #a89fae; max-width: 70ch; }
  .pair { display: flex; flex-wrap: wrap; gap: 12px; align-items: flex-start; }
  figure { margin: 0; }
  figure.wwide { flex: 1 1 560px; max-width: 900px; }
  figure.wphone { flex: 0 0 220px; }
  figcaption { font: 11px ui-monospace, monospace; color: #7e7488; margin-top: 4px; }
  img { display: block; width: 100%; border: 1px solid rgba(255,255,255,.12); border-radius: 8px; }
  .film { display: grid; grid-template-columns: repeat(auto-fill, minmax(260px, 1fr)); gap: 8px; }
</style>
<h1>Agent turn indicators and a draft that stays</h1>
<p>CLEAN-285. Every picture was taken by a script that also asserted what it shows, on a local stack with scripted agents. ${shots.length} pictures.</p>
${sections}
</html>
`;

const page = path.join(OUT, "index.html");
writeFileSync(page, html);
console.log(`\nsheet ${page}`);
