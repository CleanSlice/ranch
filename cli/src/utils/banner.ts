import { homedir } from "node:os";
import { readApiEnv } from "./localEnv";
import { readLocalVersion } from "./platform-update";
import { DEV_PORTS } from "./ports";
import { knownRanchRoot } from "./setup";
import { currentVersion } from "./version-check";

const LETTERS = [
  "██████   █████  ███    ██  ██████ ██   ██",
  "██   ██ ██   ██ ████   ██ ██      ██   ██",
  "██████  ███████ ██ ██  ██ ██      ███████",
  "██   ██ ██   ██ ██  ██ ██ ██      ██   ██",
  "██   ██ ██   ██ ██   ████  ██████ ██   ██",
];
const COMMANDS = "ranch dev · ranch status · ranch down · ranch --help";

/** The widest fixed line and one column more: some consoles wrap a full line. */
const FULL_FROM = 55;
/** What stands before a path, two of indent and nine of label, and that column. */
const BESIDE_PATH = 12;

/** Entries of the 256-colour palette nearest to the brand's #f5a16b and #c9a1e4. */
const ORANGE = 215;
const LAVENDER = 182;

interface Form {
  kind: "none" | "line" | "full";
  color: boolean;
}

export function bannerForm(
  terminal: { isTTY: boolean; columns: number; has256Colors: boolean },
  env: Record<string, string | undefined>,
  argv: string[],
): Form {
  const hidden = !terminal.isTTY || Boolean(env.CI) || env.TERM === "dumb";
  return {
    kind: hidden ? "none" : terminal.columns < FULL_FROM ? "line" : "full",
    // Switched off the way consola does it, for the list of commands below.
    color: terminal.has256Colors && env.NO_COLOR === undefined && !argv.includes("--no-color"),
  };
}

/** Chinese, Japanese and Korean letters take two columns. */
const cells = (text: string) =>
  text.length + (text.match(/[\u1100-\u115f\u2e80-\ud7ff\uf900-\uffef]/g)?.length ?? 0);

/** People share pictures of their terminal: no name of a person in the path. */
export function shortenPath(
  path: string,
  { home, max, windows }: { home: string; max: number; windows: boolean },
): string {
  const slash = windows ? "\\\\/" : "/";
  const same = (text: string) => (windows ? text.toLowerCase() : text);
  const own = home.replace(new RegExp(`[${slash}]+$`), "");
  const rest = path.slice(own.length);
  const inOwn = own !== "" && same(path).startsWith(same(own)) && new RegExp(`^([${slash}]|$)`).test(rest);
  const person = own.split(new RegExp(`[${slash}]`)).pop()?.toLowerCase();
  let short = (inOwn ? `~${rest}` : path)
    .replace(new RegExp(`((?:[${slash}](?:Users|home))+[${slash}])[^${slash}]+`, "gi"), "$1…")
    // D:\Ann, /media/ann. The last folder is the project's own name and stays.
    .replace(new RegExp(`[^${slash}]+(?=[${slash}])`, "g"), (folder) =>
      folder.toLowerCase() === person ? "…" : folder,
    );
  if (cells(short) <= max) return short;
  while (cells(short) >= max) short = short.replace(/^./su, "");
  return `…${short}`;
}

interface Facts {
  cli: string;
  ranch?: string;
  project?: string;
  addresses: { name: string; url: string }[];
}

export function renderBanner(
  facts: Facts,
  view: Form & { columns: number; home: string; windows: boolean },
): string {
  const paint = (color: number, text: string) => (view.color ? `\x1b[38;5;${color}m${text}\x1b[39m` : text);
  if (view.kind === "line") return `${paint(ORANGE, "RANCH")} v${facts.cli}`;

  const row = (label: string, value: string) => `  ${paint(LAVENDER, label.padEnd(9))}${value}`;
  return [
    "",
    ...LETTERS.map((line) => `  ${paint(ORANGE, line)}`),
    "",
    row("cli", `v${facts.cli}`),
    ...(facts.ranch ? [row("ranch", `v${facts.ranch}`)] : []),
    ...(facts.project
      ? [row("project", shortenPath(facts.project, { ...view, max: view.columns - BESIDE_PATH }))]
      : []),
    ...facts.addresses.map(({ name, url }) => row(name, url)),
    "",
    `  ${COMMANDS}`,
    "",
  ].join("\n");
}

interface BannerOptions {
  /** A local start: the addresses it is going to open are shown. */
  start?: boolean;
  /** Only this one of them is started. */
  target?: string;
}

/** File reads only: a banner waits neither for the network nor for a program. */
export function bannerFacts({ start, target }: BannerOptions): Facts {
  const cli = currentVersion();
  const root = knownRanchRoot();
  if (!root) return { cli, addresses: [] };

  const started = start ? DEV_PORTS.filter(({ name }) => !target || name === target) : [];
  return {
    cli,
    ranch: readLocalVersion(root) ?? undefined,
    project: root,
    addresses: started.map(({ name, port }) => ({
      name,
      url:
        name === "api"
          ? `http://localhost:${parseInt(readApiEnv(root).PORT ?? "", 10) || port}/api`
          : `http://localhost:${port}`,
    })),
  };
}

/** Says whether it printed. Whatever fails here, the command goes on without it. */
export function printBanner(options: BannerOptions = {}): boolean {
  try {
    const { stdout } = process;
    // Some terminals do not tell their width, and say 0.
    const columns = stdout.columns || 80;
    const form = bannerForm(
      { isTTY: stdout.isTTY, columns, has256Colors: stdout.isTTY && stdout.hasColors(256) },
      process.env,
      process.argv.slice(2),
    );
    if (form.kind === "none") return false;
    console.log(
      renderBanner(bannerFacts(options), {
        ...form,
        columns,
        home: homedir(),
        windows: process.platform === "win32",
      }),
    );
    return true;
  } catch {
    return false;
  }
}
