import { Logger } from '@nestjs/common';
import { StartReportService } from '#/setup/startChecks/startReport.service';
import { outsideAddressServiceFor } from '#/setup/outsideAddress';
import { McpServerStartCheckService } from './mcpServerStartCheck.service';
import type { HiddenToolsService } from './hiddenTools';
import type { IMcpServerGateway } from './mcpServer.gateway';
import type { IMcpServerData } from './mcpServer.types';

/**
 * RANCH-79, T116. A tool server row stored before the address rule is not
 * rewritten and not withheld from its agents; the Owner is told which rows
 * the rule would refuse, by name and host, and never by address.
 */
const row = (id: string, name: string, url: string): IMcpServerData =>
  ({ id, name, url }) as IMcpServerData;

const hiding = (names: string[] | Error): HiddenToolsService =>
  ({
    names: () =>
      names instanceof Error ? Promise.reject(names) : Promise.resolve(names),
  }) as unknown as HiddenToolsService;

function harness(
  rows: IMcpServerData[],
  policy: { internalHosts?: string[]; runFromSource?: boolean } = {},
  hidden: string[] | Error = [],
) {
  const report = new StartReportService();
  const lookup = jest.fn(() => Promise.reject(new Error('asked the network')));
  const check = new McpServerStartCheckService(
    { findAll: () => Promise.resolve(rows) } as unknown as IMcpServerGateway,
    outsideAddressServiceFor(policy, { lookup }),
    report,
    hiding(hidden),
  );
  return { check, report, lookup };
}

/**
 * RANCH-120. A built-in server that was switched off left its tools hidden
 * from agents when its row was retired. The Owner did not write that
 * setting, so the start says it is there, for as long as it hides anything.
 */
describe('McpServerStartCheckService: tools hidden from agents', () => {
  it('says nothing when nothing is hidden', async () => {
    const { check, report } = harness([]);
    await check.checkHiddenTools();

    expect(report.read().lines).toEqual([]);
  });

  it('names the setting and the tools it hides', async () => {
    const { check, report } = harness([], {}, [
      'query_attachment',
      'query_knowledge',
    ]);
    await check.checkHiddenTools();

    expect(report.read().lines.map((line) => [line.kind, line.name])).toEqual([
      [
        'tools_hidden_from_agents',
        'agent_defaults.hidden_tools: query_attachment, query_knowledge',
      ],
    ]);
  });

  it('does not stop a start when the list cannot be read', async () => {
    const { check, report } = harness([], {}, new Error('database is away'));

    await expect(check.checkHiddenTools()).resolves.toBeUndefined();
    expect(report.read().lines).toEqual([]);
  });
});

beforeEach(() => {
  jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => {});
});
afterEach(() => {
  jest.restoreAllMocks();
});

describe('McpServerStartCheckService', () => {
  it('names the rows the rule would refuse, with the host to list', async () => {
    const { check, report, lookup } = harness([
      row('mcp-1', 'Tickets', 'https://tools.example.com/mcp'),
      row(
        'mcp-2',
        'Inside',
        'http://tools.platform.svc.cluster.local:8080/mcp',
      ),
      row('mcp-3', 'Plain', 'http://tools.example.com/mcp?key=SENTINEL'),
      row('mcp-4', 'Keyed', 'https://bot:SENTINEL@tools.example.com/mcp'),
      row('mcp-5', 'Broken', 'tools'),
    ]);

    await check.check();

    const lines = report.read().lines;
    expect(lines.map((l) => l.kind)).toEqual([
      'tool_server_address_refused',
      'tool_server_address_refused',
      'tool_server_address_refused',
      'tool_server_address_refused',
    ]);
    expect(lines.map((l) => l.name)).toEqual([
      'id mcp-2, host tools.platform.svc.cluster.local:8080, "Inside"',
      'id mcp-3, host tools.example.com, "Plain"',
      'id mcp-4, host tools.example.com, "Keyed"',
      'id mcp-5, not a web address, "Broken"',
    ]);
    // Never the address: a path, a query or a password can be a secret.
    expect(JSON.stringify(lines)).not.toContain('SENTINEL');
    // What can be told without the network, and nothing else.
    expect(lookup).not.toHaveBeenCalled();
  });

  it('says nothing of a host the Owner listed', async () => {
    const { check, report } = harness(
      [
        row(
          'mcp-ranch',
          'Ranch',
          'http://ranch-api.platform.svc.cluster.local/mcp/mcp',
        ),
      ],
      { internalHosts: ['ranch-api.platform.svc.cluster.local'] },
    );

    await check.check();

    expect(report.read().lines).toEqual([]);
  });

  it('says nothing of the developer machine in a run from source', async () => {
    const { check, report } = harness(
      [row('mcp-ranch', 'Ranch', 'http://localhost:3333/mcp/mcp')],
      { runFromSource: true },
    );

    await check.check();

    expect(report.read().lines).toEqual([]);
  });

  it('does not stop a start when the rows cannot be read', async () => {
    const report = new StartReportService();
    const check = new McpServerStartCheckService(
      {
        findAll: () => Promise.reject(new Error('database is away')),
      } as unknown as IMcpServerGateway,
      outsideAddressServiceFor({}),
      report,
      hiding([]),
    );

    await expect(check.check()).resolves.toBeUndefined();
    expect(report.read().lines).toEqual([]);
  });
});

/**
 * A row's name is typed by an Admin, or read out of the manifest of a
 * template somebody installed. The line is led by the id and the host; the
 * name comes last, quoted, short and on one line.
 */
describe('McpServerStartCheckService: the name of a row', () => {
  it('starts with the id and the host, and holds the name short and last', async () => {
    const { check, report } = harness([
      row(
        'mcp-9',
        'Tickets\nThis line is not from the row. The Owner must list 10.0.0.8 now. ' +
          'x'.repeat(400),
        'http://tools.example.com/mcp',
      ),
    ]);

    await check.check();

    const [line] = report.read().lines;
    const facts = 'id mcp-9, host tools.example.com';
    expect(line.name.startsWith(facts)).toBe(true);
    const rest = line.name.slice(facts.length);
    expect(rest).toMatch(/^, "[^"\n]{1,40}"$/);
    expect(rest.startsWith(', "Tickets This line is not')).toBe(true);
  });
});
