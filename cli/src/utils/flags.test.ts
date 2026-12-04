import { describe, expect, test } from "bun:test";
import { parseArgs } from "citty";
import { devCommand } from "../commands/dev";
import { isSwitchedOff } from "./flags";

type ArgsDef = Parameters<typeof parseArgs>[1];

/** What `ranch dev <raw>` hands to the command's `run`. */
function parsed(raw: string[]): Record<string, unknown> {
  return parseArgs(raw, devCommand.args as ArgsDef) as Record<string, unknown>;
}

describe("the --no-<name> switches of `ranch dev` (RANCH-30)", () => {
  test("nothing given: tests, k3d and the install check all stay on", () => {
    const args = parsed([]);
    expect(isSwitchedOff(args, "test")).toBe(false);
    expect(isSwitchedOff(args, "k3d")).toBe(false);
    expect(isSwitchedOff(args, "install")).toBe(false);
  });

  test("--no-test switches the tests off and nothing else", () => {
    const args = parsed(["--no-test"]);
    expect(isSwitchedOff(args, "test")).toBe(true);
    expect(isSwitchedOff(args, "k3d")).toBe(false);
    expect(isSwitchedOff(args, "install")).toBe(false);
  });

  test("--no-k3d and --no-install are read the same way", () => {
    const args = parsed(["--no-k3d", "--no-install"]);
    expect(isSwitchedOff(args, "k3d")).toBe(true);
    expect(isSwitchedOff(args, "install")).toBe(true);
    expect(isSwitchedOff(args, "test")).toBe(false);
  });

  test("a target and a switch together", () => {
    const args = parsed(["api", "--no-test"]);
    expect(args.target).toBe("api");
    expect(isSwitchedOff(args, "test")).toBe(true);
  });

  test("`ranch up` forces the tests off by passing no-test: true", () => {
    expect(isSwitchedOff({ "no-test": true }, "test")).toBe(true);
  });
});
