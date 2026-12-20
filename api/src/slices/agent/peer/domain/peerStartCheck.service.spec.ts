import { Logger } from '@nestjs/common';
import { StartReportService } from '#/setup/startChecks/startReport.service';
import { outsideAddressServiceFor } from '#/setup/outsideAddress';
import { PeerStartCheckService } from './peerStartCheck.service';
import type { IPeerGateway } from './peer.gateway';
import type { IAgentPeerData } from './peer.types';

/**
 * RANCH-79, T116. An outside colleague whose card or interface address the
 * rule refuses is named to the Owner at start, by connection and host.
 */
const peer = (
  id: string,
  cardUrl: string,
  interfaceUrl: string,
  name = 'Helper',
) =>
  ({
    id,
    agentId: 'agent-1',
    cardUrl,
    cardSnapshot: {
      name,
      supportedInterfaces: [
        {
          url: interfaceUrl,
          protocolBinding: 'JSONRPC',
          protocolVersion: '1.0',
        },
      ],
    },
  }) as unknown as IAgentPeerData;

function harness(rows: IAgentPeerData[], internalHosts: string[] = []) {
  const report = new StartReportService();
  const lookup = jest.fn(() => Promise.reject(new Error('asked the network')));
  const check = new PeerStartCheckService(
    { listExternal: () => Promise.resolve(rows) } as unknown as IPeerGateway,
    outsideAddressServiceFor({ internalHosts }, { lookup }),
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

describe('PeerStartCheckService', () => {
  it('names a colleague whose card or interface address the rule would refuse', async () => {
    const { check, report, lookup } = harness([
      peer(
        'p-1',
        'https://a.example.com/card.json',
        'https://a.example.com/a2a',
      ),
      peer(
        'p-2',
        'http://b.example.com/card.json?t=SENTINEL',
        'https://b.example.com/a2a',
        'Plain',
      ),
      peer(
        'p-3',
        'https://c.example.com/card.json',
        'http://10.0.0.8:9000/a2a?t=SENTINEL',
        'Inward',
      ),
    ]);

    await check.check();

    const lines = report.read().lines;
    expect(lines.map((l) => [l.kind, l.name])).toEqual([
      [
        'peer_address_refused',
        'Plain (connection p-2 of agent agent-1), host b.example.com',
      ],
      [
        'peer_address_refused',
        'Inward (connection p-3 of agent agent-1), host 10.0.0.8:9000',
      ],
    ]);
    expect(JSON.stringify(lines)).not.toContain('SENTINEL');
    expect(lookup).not.toHaveBeenCalled();
  });

  it('judges what a card names without the list, unless the card is on that listed host', async () => {
    const { check, report } = harness(
      [
        // A listed host speaking of itself: nothing to say.
        peer(
          'p-1',
          'http://tools.internal/card.json',
          'http://tools.internal/a2a',
        ),
        // An outside card naming a listed host: refused, so said.
        peer(
          'p-2',
          'https://a.example.com/card.json',
          'http://tools.internal/a2a',
          'Outside',
        ),
      ],
      ['tools.internal'],
    );

    await check.check();

    expect(report.read().lines.map((l) => l.name)).toEqual([
      'Outside (connection p-2 of agent agent-1), host tools.internal',
    ]);
  });

  it('does not stop a start when the rows cannot be read', async () => {
    const report = new StartReportService();
    const check = new PeerStartCheckService(
      {
        listExternal: () => Promise.reject(new Error('database is away')),
      } as unknown as IPeerGateway,
      outsideAddressServiceFor({}),
      report,
    );

    await expect(check.check()).resolves.toBeUndefined();
    expect(report.read().lines).toEqual([]);
  });
});
