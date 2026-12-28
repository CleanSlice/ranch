/**
 * The coverage of console routes by tools, held by a file (RANCH-122).
 *
 * Routes are read from the module graph (`appRoutes()`, the fixture the
 * guard specs use), tools from the `@Tool` metadata the way the registry
 * reads it. Left out by rule, not by hand: routes marked `@Public()` (a
 * sign-in, a webhook, a runtime's service call behind its own guard), routes
 * no person's role opens, and the tool server's own endpoints.
 *
 * To see where the table stands, run with a report path:
 *
 *   cd api && TOOL_COVERAGE_REPORT=/some/file.json \
 *     NODE_OPTIONS=--experimental-vm-modules npx jest src/slices/mcp/toolCoverage.spec.ts
 */
import 'reflect-metadata';
import { readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { UserRoleTypes } from '#/user/user/domain';
import {
  admits,
  appRoutes,
  type IRouteRow,
} from '#/user/auth/guards/__fixtures__/routeTable';
import { MCP_TOOL_METADATA_KEY, type ToolMetadata } from './decorators';
import { TOOL_COVERAGE, type IToolCoverageEntry } from './toolCoverage.table';

jest.mock('@kubernetes/client-node', () => ({
  KubeConfig: class {
    loadFromDefault() {}
    loadFromCluster() {}
    makeApiClient() {
      return {};
    }
  },
  CoreV1Api: class {},
  CustomObjectsApi: class {},
  Log: class {},
  Watch: class {},
}));

const SLICES = join(__dirname, '..');
const PERSON_ROLES = [
  UserRoleTypes.Owner,
  UserRoleTypes.Admin,
  UserRoleTypes.User,
];

/** The tool server's own endpoints: the thing the table is about, not in it. */
const isToolServerRoute = (route: string): boolean => / \/mcp\//.test(route);

/** A route a signed-in person's console can call. */
const inScope = (row: IRouteRow): boolean =>
  !row.isPublic &&
  !isToolServerRoute(row.route) &&
  PERSON_ROLES.some((role) => admits(row, role));

function toolFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      if (entry !== 'node_modules') out.push(...toolFiles(full));
    } else if (entry.endsWith('.tool.ts')) {
      out.push(full);
    }
  }
  return out.sort();
}

function registeredTools(): Set<string> {
  const names = new Set<string>();
  for (const file of toolFiles(SLICES)) {
    // eslint-disable-next-line @typescript-eslint/no-require-imports, @typescript-eslint/no-var-requires
    const mod = require(file) as Record<string, unknown>;
    for (const exported of Object.values(mod)) {
      if (typeof exported !== 'function' || !exported.prototype) continue;
      const proto = exported.prototype as Record<string, unknown>;
      for (const method of Object.getOwnPropertyNames(proto)) {
        if (method === 'constructor') continue;
        const ref = Object.getOwnPropertyDescriptor(proto, method)
          ?.value as unknown;
        if (typeof ref !== 'function') continue;
        const metadata = Reflect.getMetadata(MCP_TOOL_METADATA_KEY, ref) as
          | ToolMetadata
          | undefined;
        if (metadata) names.add(metadata.name);
      }
    }
  }
  return names;
}

const kindsOf = (entry: IToolCoverageEntry): string[] =>
  (['tools', 'consoleOnly', 'gap'] as const).filter((kind) => kind in entry);

describe('every console route is filed with its tool', () => {
  const routes = appRoutes().filter(inScope);
  const byRoute = new Map(routes.map((row) => [row.route, row]));
  const tools = registeredTools();
  const filed = Object.entries(TOOL_COVERAGE);

  afterAll(() => {
    const report = process.env.TOOL_COVERAGE_REPORT;
    if (!report) return;
    const count = (kind: string) =>
      filed.filter(([, entry]) => kind in entry).length;
    writeFileSync(
      report,
      JSON.stringify(
        {
          routes: routes.length,
          withTools: count('tools'),
          consoleOnly: count('consoleOnly'),
          gaps: count('gap'),
          unfiled: routes
            .filter((row) => !(row.route in TOOL_COVERAGE))
            .map((row) => ({ route: row.route, controller: row.controller })),
        },
        null,
        2,
      ),
    );
  });

  it('finds the routes and the tools (sanity)', () => {
    expect(routes.length).toBeGreaterThan(150);
    expect(tools.size).toBeGreaterThan(150);
  });

  it('has a row for every route a person may call', () => {
    // A new route: add its row to toolCoverage.table.ts, with the tool that
    // does the same, or the reason there is none.
    const unfiled = routes
      .map((row) => row.route)
      .filter((route) => !(route in TOOL_COVERAGE))
      .sort();
    expect(unfiled).toEqual([]);
  });

  it('has no row for a route that is gone, public, or not a person’s', () => {
    const stale = filed
      .map(([route]) => route)
      .filter((route) => !byRoute.has(route))
      .sort();
    expect(stale).toEqual([]);
  });

  it('says exactly one thing in every row', () => {
    const unclear = filed
      .filter(([, entry]) => kindsOf(entry).length !== 1)
      .map(([route]) => route);
    expect(unclear).toEqual([]);
  });

  it('names only tools that are registered, and at least one', () => {
    const wrong: string[] = [];
    for (const [route, entry] of filed) {
      if (!('tools' in entry)) continue;
      if (entry.tools.length === 0) wrong.push(`${route}: no tool named`);
      for (const name of entry.tools) {
        if (!tools.has(name)) wrong.push(`${route}: ${name}`);
      }
    }
    expect(wrong).toEqual([]);
  });

  it('gives a reason for every route that stays in the console', () => {
    const bare = filed
      .filter(
        ([, entry]) =>
          'consoleOnly' in entry && entry.consoleOnly.trim().length < 20,
      )
      .map(([route]) => route);
    expect(bare).toEqual([]);
  });

  it('names the task for every gap', () => {
    const untracked = filed
      .filter(([, entry]) => 'gap' in entry && !/^RANCH-\d+\b/.test(entry.gap))
      .map(([route]) => route);
    expect(untracked).toEqual([]);
  });
});
