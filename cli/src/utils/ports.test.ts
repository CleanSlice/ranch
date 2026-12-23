import { describe, expect, test } from "bun:test";
import { DEV_PORT_NUMBERS, DEV_PORTS } from "./ports";

describe("DEV_PORTS", () => {
  test("lists the local dev services and excludes cluster-only port 3002", () => {
    expect(DEV_PORTS).toEqual([
      { port: 3333, name: "api" },
      { port: 3000, name: "app" },
      { port: 3001, name: "admin" },
    ]);
    expect(DEV_PORT_NUMBERS).toEqual([3333, 3000, 3001]);
    expect(DEV_PORT_NUMBERS).not.toContain(3002);
  });
});
