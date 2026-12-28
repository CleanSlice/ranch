import { describe, expect, test } from "bun:test";
import { PATH_BLOCK, isBinPersisted } from "./pathSetup";

describe("isBinPersisted", () => {
  test("knows bun's own installer, and the block this CLI writes", () => {
    expect(isBinPersisted('export PATH="$HOME/.bun/bin:$PATH"\n')).toBe(true);
    expect(isBinPersisted("# Added by ranch CLI to keep bun's global bin dir on PATH\n")).toBe(true);
    expect(isBinPersisted(`alias ll="ls -l"\n${PATH_BLOCK}`)).toBe(true);
  });

  test("an empty file and another PATH line are not it", () => {
    expect(isBinPersisted("")).toBe(false);
    expect(isBinPersisted('export PATH="$HOME/.local/bin:$PATH"\n')).toBe(false);
  });
});
