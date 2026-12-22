import { describe, expect, test } from "bun:test";
import { compareSemver } from "./version-check";

/**
 * compareSemver decides both the "a newer version is available" banner and
 * what `ranch upgrade` installs, so its ordering is pinned here.
 */
describe("compareSemver", () => {
  test("equal versions compare as 0", () => {
    expect(compareSemver("1.2.3", "1.2.3")).toBe(0);
    expect(compareSemver("0.0.0", "0.0.0")).toBe(0);
  });

  test("orders by major, then minor, then patch", () => {
    expect(compareSemver("2.0.0", "1.9.9")).toBe(1);
    expect(compareSemver("1.9.9", "2.0.0")).toBe(-1);
    expect(compareSemver("1.3.0", "1.2.9")).toBe(1);
    expect(compareSemver("1.2.9", "1.3.0")).toBe(-1);
    expect(compareSemver("1.2.4", "1.2.3")).toBe(1);
    expect(compareSemver("1.2.3", "1.2.4")).toBe(-1);
  });

  test("compares numbers, not strings", () => {
    expect(compareSemver("1.10.0", "1.9.0")).toBe(1);
    expect(compareSemver("10.0.0", "9.0.0")).toBe(1);
  });

  test("sorts a list of versions", () => {
    const versions = ["1.10.0", "0.9.9", "1.2.3", "2.0.0", "1.2.10"];
    expect([...versions].sort(compareSemver)).toEqual([
      "0.9.9",
      "1.2.3",
      "1.2.10",
      "1.10.0",
      "2.0.0",
    ]);
  });

  test("malformed or pre-release input records today's behaviour: equal (0)", () => {
    expect(compareSemver("1.2.0-beta", "1.2.0")).toBe(0);
    expect(compareSemver("1.2", "9.9.9")).toBe(0);
    expect(compareSemver("v1.2.3", "1.2.3")).toBe(0);
    expect(compareSemver("", "1.0.0")).toBe(0);
    expect(compareSemver("latest", "0.0.1")).toBe(0);
  });
});
