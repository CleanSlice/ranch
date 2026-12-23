import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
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
