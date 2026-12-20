import { Logger } from '@nestjs/common';
import { StartReportService } from '#/setup/startChecks/startReport.service';
import { outsideAddressServiceFor } from '#/setup/outsideAddress';
import { McpServerStartCheckService } from './mcpServerStartCheck.service';
import type { IMcpServerGateway } from './mcpServer.gateway';
import type { IMcpServerData } from './mcpServer.types';

/**
 * RANCH-79, T116. A tool server row stored before the address rule is not
 * rewritten and not withheld from its agents; the Owner is told which rows
 * the rule would refuse, by name and host, and never by address.
 */
const row = (id: string, name: string, url: string): IMcpServerData =>
  ({ id, name, url }) as IMcpServerData;

function harness(
  rows: IMcpServerData[],
  policy: { internalHosts?: string[]; runFromSource?: boolean } = {},
) {
  const report = new StartReportService();
  const lookup = jest.fn(() => Promise.reject(new Error('asked the network')));
  const check = new McpServerStartCheckService(
    { findAll: () => Promise.resolve(rows) } as unknown as IMcpServerGateway,
    outsideAddressServiceFor(policy, { lookup }),
    report,
  );
  return { check, report, lookup };
}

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
      'Inside (id mcp-2), host tools.platform.svc.cluster.local:8080',
      'Plain (id mcp-3), host tools.example.com',
      'Keyed (id mcp-4), host tools.example.com',
      'Broken (id mcp-5), not a web address',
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
    );

    await expect(check.check()).resolves.toBeUndefined();
    expect(report.read().lines).toEqual([]);
  });
});
