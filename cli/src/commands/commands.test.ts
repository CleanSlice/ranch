import { describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve } from "node:path";

const CLI_ENTRY = resolve(import.meta.dir, "..", "cli.ts");

function runOutsideCheckout(args: string[]) {
  const emptyDir = mkdtempSync(resolve(tmpdir(), "ranch-arg-check-"));
  try {
    return Bun.spawnSync([process.execPath, "run", CLI_ENTRY, ...args], {
      cwd: emptyDir,
      env: {
        ...process.env,
        HOME: emptyDir,
        USERPROFILE: emptyDir,
        XDG_CONFIG_HOME: emptyDir,
        RANCH_NO_UPDATE_CHECK: "1",
        // `bun test` sets it to "test", and consola then prints errors only.
        NODE_ENV: "production",
      },
      stdout: "pipe",
      stderr: "pipe",
    });
  } finally {
    try {
      rmSync(emptyDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
    } catch {}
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
