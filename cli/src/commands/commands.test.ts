import { describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve } from "node:path";

const CLI_ENTRY = resolve(import.meta.dir, "..", "cli.ts");

const newDir = () => mkdtempSync(resolve(tmpdir(), "ranch-arg-check-"));

function removeDir(dir: string): void {
  try {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  } catch {}
}

const envIn = (dir: string) => ({
  ...process.env,
  HOME: dir,
  USERPROFILE: dir,
  XDG_CONFIG_HOME: dir,
  RANCH_NO_UPDATE_CHECK: "1",
  // `bun test` sets it to "test", and consola then prints errors only.
  NODE_ENV: "production",
});

function runOutsideCheckout(args: string[]) {
  const emptyDir = newDir();
  try {
    return Bun.spawnSync([process.execPath, "run", CLI_ENTRY, ...args], {
      cwd: emptyDir,
      env: envIn(emptyDir),
      stdout: "pipe",
      stderr: "pipe",
    });
  } finally {
    removeDir(emptyDir);
  }
}

/** What stands in a real terminal when `until` appears; the command is stopped there. */
async function inTerminal(args: string[], until: string): Promise<string> {
  const emptyDir = newDir();
  let screen = "";
  try {
    const child = Bun.spawn([process.execPath, "run", CLI_ENTRY, ...args], {
      cwd: emptyDir,
      env: { ...envIn(emptyDir), APPDATA: emptyDir, RANCH_ROOT: "", CI: "", TERM: "xterm-256color" },
      terminal: {
        cols: 100,
        rows: 60,
        data(_, chunk) {
          screen += Buffer.from(chunk).toString();
          if (screen.includes(until)) child.kill();
        },
      },
    });
    await child.exited;
    return screen;
  } finally {
    removeDir(emptyDir);
  }
}

describe("early argument validation (#355)", () => {
  test("ranch db rejects an unknown action before setup", () => {
    const res = runOutsideCheckout(["db", "strat"]);
    const combined = res.stdout.toString() + res.stderr.toString();
    expect(res.exitCode).toBe(1);
    expect(combined).toContain("Unknown action: strat");
    expect(combined).not.toContain("Ranch project not found");
  });

  test("ranch dev rejects an unknown target before setup or updates", () => {
    const res = runOutsideCheckout(["dev", "mobile"]);
    const combined = res.stdout.toString() + res.stderr.toString();
    expect(res.exitCode).toBe(1);
    expect(combined).toContain("Unknown target: mobile");
    expect(combined).not.toContain("Ranch project not found");
  });
});

describe("output that goes to a file or a program (RANCH-117)", () => {
  const { version } = JSON.parse(readFileSync(resolve(import.meta.dir, "..", "..", "package.json"), "utf8"));

  test.each([
    [[], 1, [`(ranch v${version})`, "No command specified."]],
    [["--no-color"], 1, [`(ranch v${version})`, "No command specified."]],
    [["--help"], 0, [`(ranch v${version})`, "COMMANDS"]],
    [["--version"], 0, [version]],
    [["dev", "--help"], 0, [`(ranch dev v${version})`, "--no-k3d"]],
    [["dev", "mobile"], 1, ["Unknown target: mobile"]],
    [["nope"], 1, ["Unknown command"]],
  ])("ranch %p ends with %p, as ever, and has no banner", (args, code, texts) => {
    const res = runOutsideCheckout(args as string[]);
    const combined = res.stdout.toString() + res.stderr.toString();
    expect(res.exitCode).toBe(code as number);
    for (const text of texts as string[]) expect(combined).toContain(text);
    expect(combined).not.toContain("█");
  });
});

describe("the banner in a terminal (RANCH-117)", () => {
  test("ranch: the banner, then the list of commands without the version", async () => {
    const screen = await inTerminal([], "No command specified.");
    expect(screen).toContain("██████");
    expect(screen.indexOf("(ranch)")).toBeGreaterThan(screen.lastIndexOf("█"));
  });

  test("ranch dev: the banner before the first question", async () => {
    const screen = await inTerminal(["dev"], "Ranch project not found");
    expect(screen).toContain("██████");
    expect(screen.indexOf("Ranch project not found")).toBeGreaterThan(screen.lastIndexOf("█"));
  });

  test.each([
    [["--help"], "COMMANDS"],
    [["dev", "mobile"], "Unknown target"],
  ])("ranch %p has none", async (args, until) => {
    const screen = await inTerminal(args, until);
    expect(screen).toContain(until);
    expect(screen).not.toContain("█");
  });
});
