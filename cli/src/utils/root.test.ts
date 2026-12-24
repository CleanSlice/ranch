import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { findRanchRoot, isRanchProject } from "./root";

const tempDirs: string[] = [];
const originalRanchRoot = process.env.RANCH_ROOT;

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  if (originalRanchRoot === undefined) {
    delete process.env.RANCH_ROOT;
  } else {
    process.env.RANCH_ROOT = originalRanchRoot;
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    try {
      rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
    } catch {}
  }
});

describe("isRanchProject", () => {
  test("returns true when package.json is named ranch", () => {
    const dir = makeTempDir("ranch-valid-");
    writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "ranch" }));
    expect(isRanchProject(dir)).toBe(true);
  });

  test("returns false for another package name or missing package.json", () => {
    const other = makeTempDir("ranch-other-");
    writeFileSync(join(other, "package.json"), JSON.stringify({ name: "other-app" }));
    expect(isRanchProject(other)).toBe(false);

    const empty = makeTempDir("ranch-empty-");
    expect(isRanchProject(empty)).toBe(false);
  });

  test("returns false when package.json contains invalid JSON", () => {
    const bad = makeTempDir("ranch-invalid-json-");
    writeFileSync(join(bad, "package.json"), "{ not valid json");
    expect(isRanchProject(bad)).toBe(false);
  });
});

describe("findRanchRoot", () => {
  test("walks up from a nested directory to find the ranch root", () => {
    delete process.env.RANCH_ROOT;
    const root = makeTempDir("ranch-walk-");
    writeFileSync(join(root, "package.json"), JSON.stringify({ name: "ranch" }));
    const nested = join(root, "cli", "src", "utils");
    mkdirSync(nested, { recursive: true });
    expect(findRanchRoot(nested)).toBe(resolve(root));

    const outside = makeTempDir("ranch-outside-");
    expect(findRanchRoot(outside)).toBeNull();
  });

  test("uses RANCH_ROOT when it points to a valid ranch checkout", () => {
    const envRoot = makeTempDir("ranch-env-valid-");
    writeFileSync(join(envRoot, "package.json"), JSON.stringify({ name: "ranch" }));
    const unrelatedStart = makeTempDir("ranch-start-");
    process.env.RANCH_ROOT = envRoot;

    expect(findRanchRoot(unrelatedStart)).toBe(resolve(envRoot));
  });

  test("returns null when RANCH_ROOT points to an invalid path", () => {
    const localRoot = makeTempDir("ranch-local-");
    writeFileSync(join(localRoot, "package.json"), JSON.stringify({ name: "ranch" }));
    const invalidEnv = makeTempDir("ranch-env-invalid-");
    process.env.RANCH_ROOT = invalidEnv;

    expect(findRanchRoot(localRoot)).toBeNull();
  });
});
