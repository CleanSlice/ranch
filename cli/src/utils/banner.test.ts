import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { bannerFacts, bannerForm, renderBanner, shortenPath } from "./banner";

const terminal = { isTTY: true, columns: 80, has256Colors: true };

describe("bannerForm", () => {
  test("none outside a terminal, in CI and in a dumb terminal", () => {
    expect(bannerForm({ ...terminal, isTTY: false }, {}, []).kind).toBe("none");
    expect(bannerForm(terminal, { CI: "true" }, []).kind).toBe("none");
    expect(bannerForm(terminal, { TERM: "dumb" }, []).kind).toBe("none");
  });

  test("one line below 55 columns, full from 55", () => {
    expect(bannerForm({ ...terminal, columns: 54 }, {}, []).kind).toBe("line");
    expect(bannerForm({ ...terminal, columns: 55 }, {}, []).kind).toBe("full");
  });

  test("no colour when it is switched off or the terminal has too few", () => {
    expect(bannerForm(terminal, { TERM: "xterm-256color" }, ["dev"])).toEqual({ kind: "full", color: true });
    expect(bannerForm(terminal, { NO_COLOR: "1" }, []).color).toBe(false);
    expect(bannerForm(terminal, {}, ["dev", "--no-color"]).color).toBe(false);
    expect(bannerForm({ ...terminal, has256Colors: false }, {}, []).color).toBe(false);
  });
});

describe("shortenPath", () => {
  const posix = { home: "/home/ann", max: 60, windows: false };
  const windows = { home: "C:\\Users\\Ann", max: 60, windows: true };

  test("the home folder becomes ~", () => {
    expect(shortenPath("/home/ann/code/ranch", posix)).toBe("~/code/ranch");
    expect(shortenPath("/home/ann", posix)).toBe("~");
    expect(shortenPath("/home/ann/ranch", { ...posix, home: "/home/ann/" })).toBe("~/ranch");
    expect(shortenPath("c:\\users\\ann\\ranch", windows)).toBe("~\\ranch");
    expect(shortenPath("/srv/ranch", { ...posix, home: "/" })).toBe("/srv/ranch");
  });

  test("the name of another person's home is hidden, wherever it stands", () => {
    expect(shortenPath("/home/anna/ranch", posix)).toBe("/home/…/ranch");
    expect(shortenPath("/Users/bob/ranch", posix)).toBe("/Users/…/ranch");
    expect(shortenPath("/mnt/c/Users/bob/ranch", posix)).toBe("/mnt/c/Users/…/ranch");
    expect(shortenPath("E:\\backup\\USERS\\bob\\ranch", windows)).toBe("E:\\backup\\USERS\\…\\ranch");
    expect(shortenPath("/home/ann/backup/home/bob/ranch", posix)).toBe("~/backup/home/…/ranch");
    // WSL and macOS keep the letters as they were typed.
    expect(shortenPath("/mnt/c/users/bob/ranch", posix)).toBe("/mnt/c/users/…/ranch");
    expect(shortenPath("/home/users/bob/ranch", posix)).toBe("/home/users/…/ranch");
  });

  test("the person's own name is hidden outside their home too, but not the project's", () => {
    expect(shortenPath("D:\\Ann\\ranch", windows)).toBe("D:\\…\\ranch");
    expect(shortenPath("/media/ann/USB/ranch", posix)).toBe("/media/…/USB/ranch");
    expect(shortenPath("/data/anna/ranch", posix)).toBe("/data/anna/ranch");
    expect(shortenPath("/opt/ranch", { ...posix, home: "/home/ranch" })).toBe("/opt/ranch");
  });

  test("a path that is too long keeps its end", () => {
    const short = shortenPath("/srv/a-very-long-folder-name/projects/ranch", { ...posix, max: 20 });
    expect(short).toBe("…name/projects/ranch");
    expect(short.length).toBe(20);
    expect(shortenPath("/srv/projects/ranch", { ...posix, max: 19 })).toBe("/srv/projects/ranch");
  });
});

describe("renderBanner", () => {
  const facts = {
    cli: "0.1.18",
    ranch: "0.3.210",
    project: "/home/ann/code/ranch",
    addresses: [
      { name: "api", url: "http://localhost:3333/api" },
      { name: "app", url: "http://localhost:3000" },
      { name: "admin", url: "http://localhost:3001" },
    ],
  };
  const view = { kind: "full", color: false, columns: 80, home: "/home/ann", windows: false } as const;

  test("is the picture of the contract", () => {
    expect(renderBanner(facts, view)).toBe(`
  ██████   █████  ███    ██  ██████ ██   ██
  ██   ██ ██   ██ ████   ██ ██      ██   ██
  ██████  ███████ ██ ██  ██ ██      ███████
  ██   ██ ██   ██ ██  ██ ██ ██      ██   ██
  ██   ██ ██   ██ ██   ████  ██████ ██   ██

  cli      v0.1.18
  ranch    v0.3.210
  project  ~/code/ranch
  api      http://localhost:3333/api
  app      http://localhost:3000
  admin    http://localhost:3001

  ranch dev · ranch status · ranch down · ranch --help
`);
  });

  test("leaves out what is not known", () => {
    const text = renderBanner({ cli: "0.1.18", addresses: [] }, view);
    expect(text).toContain("  cli      v0.1.18\n\n  ranch dev");
    expect(text).not.toContain("project");
  });

  test("no line is as wide as the terminal, at the narrowest too", () => {
    for (const name of ["folder/", "試作版/"]) {
      const deep = { ...facts, project: `/srv/${name.repeat(20)}ranch` };
      for (const columns of [55, 80, 120]) {
        const widths = renderBanner(deep, { ...view, columns }).split("\n").map((line) => Bun.stringWidth(line));
        expect(Math.max(...widths)).toBeLessThan(columns);
      }
    }
  });

  test("the narrow form is the name and the version", () => {
    expect(renderBanner(facts, { ...view, kind: "line", columns: 40 })).toBe("RANCH v0.1.18");
  });

  test("colour changes the look and not the text", () => {
    for (const kind of ["full", "line"] as const) {
      const plain = renderBanner(facts, { ...view, kind });
      const painted = renderBanner(facts, { ...view, kind, color: true });
      expect(plain).not.toContain("\x1b");
      expect(painted).toContain("\x1b[38;5;215m");
      expect(painted).toContain("\x1b[39m");
      expect(painted.replace(/\x1b\[[\d;]*m/g, "")).toBe(plain);
    }
  });
});

describe("bannerFacts", () => {
  const dirs: string[] = [];
  const saved = { RANCH_ROOT: process.env.RANCH_ROOT, XDG_CONFIG_HOME: process.env.XDG_CONFIG_HOME, APPDATA: process.env.APPDATA };
  const cwd = process.cwd();

  function folder(files: Record<string, string> = {}): string {
    const dir = mkdtempSync(join(tmpdir(), "ranch-banner-"));
    dirs.push(dir);
    for (const [name, text] of Object.entries(files)) {
      mkdirSync(join(dir, name, ".."), { recursive: true });
      writeFileSync(join(dir, name), text);
    }
    return dir;
  }

  /** A machine where the CLI has saved `projectRoot`, or nothing. */
  function machine(projectRoot?: string): void {
    delete process.env.RANCH_ROOT;
    const config = folder(projectRoot ? { "ranch/config.json": JSON.stringify({ projectRoot }) } : {});
    process.env.XDG_CONFIG_HOME = config;
    process.env.APPDATA = config;
    process.chdir(config);
  }

  const project = (env?: string) =>
    folder({
      "package.json": JSON.stringify({ name: "ranch", version: "0.3.215" }),
      ...(env === undefined ? {} : { "api/.env": env }),
    });

  afterAll(() => {
    process.chdir(cwd);
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    for (const dir of dirs) rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  });

  test("only the CLI's version while no project is known", () => {
    machine();
    expect(bannerFacts({ start: true })).toEqual({ cli: expect.stringMatching(/^\d+\.\d+\.\d+$/), addresses: [] });
    machine(folder());
    expect(bannerFacts({ start: true }).project).toBeUndefined();
  });

  test("the saved project, without addresses when nothing is started", () => {
    const root = project();
    machine(root);
    expect(bannerFacts({})).toMatchObject({ ranch: "0.3.215", project: root, addresses: [] });
  });

  test("a start names its addresses, the API's port from api/.env", () => {
    machine(project("PORT=4444\n"));
    expect(bannerFacts({ start: true }).addresses).toEqual([
      { name: "api", url: "http://localhost:4444/api" },
      { name: "app", url: "http://localhost:3000" },
      { name: "admin", url: "http://localhost:3001" },
    ]);
    expect(bannerFacts({ start: true, target: "admin" }).addresses).toEqual([{ name: "admin", url: "http://localhost:3001" }]);
    machine(project("PORT=4444 # 3333 is taken\n"));
    expect(bannerFacts({ start: true, target: "api" }).addresses).toEqual([{ name: "api", url: "http://localhost:4444/api" }]);
  });

  test("3333 without a usable port in api/.env", () => {
    for (const env of [undefined, "", "PORT=\n", "PORT=soon\n"]) {
      machine(project(env));
      expect(bannerFacts({ start: true, target: "api" }).addresses).toEqual([{ name: "api", url: "http://localhost:3333/api" }]);
    }
  });
});
