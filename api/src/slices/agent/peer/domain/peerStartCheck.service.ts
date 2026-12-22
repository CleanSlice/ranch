import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import {
  StartReportService,
  startReportName,
} from '#/setup/startChecks/startReport.service';
import { shownHost } from '#/setup/remoteText';
import { OutsideAddressService, internalHostOf } from '#/setup/outsideAddress';
import { IPeerGateway } from './peer.gateway';
import { selectCallableInterface } from './a2a.legacy';

/**
 * Says at start which outside agents connected as colleagues have an
 * address the outside-address rule does not accept (RANCH-79).
 *
 * A question to such a colleague is refused when it is asked. That is the
 * first the person asking hears of it, so the Owner is told at start
 * instead, connection by connection, with the host that would have to be
 * on the internal host list if it is the installation's own.
 *
 * Two addresses are judged, the way delegation judges them: the card
 * address a person typed, with the Owner's list; and the interface address
 * the card names, without it, unless the card was read from a listed host
 * and names that same host. Agents of this installation are not read here:
 * their address is built from this API's own base at every call.
 *
 * Only what can be told without the network. A line names the connection
 * by what this installation knows itself (its id, the agent it belongs to)
 * and a host, never an address. The name on the card is written by whoever
 * serves the card, and this report is read by the Owner and by the Ranch
 * assistant: it comes last, quoted and short, and is left out when the line
 * has no room for it. It waits for the list to be seeded without holding
 * the start; a failure is logged and stops nothing.
 */
@Injectable()
export class PeerStartCheckService implements OnApplicationBootstrap {
  private readonly logger = new Logger(PeerStartCheckService.name);

  constructor(
    private readonly peers: IPeerGateway,
    private readonly outside: OutsideAddressService,
    private readonly report: StartReportService,
  ) {}

  onApplicationBootstrap(): void {
    void this.outside.whenSeeded().then(() => this.check());
  }

  async check(): Promise<void> {
    try {
      const policy = await this.outside.policy();
      for (const peer of await this.peers.listExternal()) {
        const refused = await this.refusedAddressOf(peer, policy);
        if (!refused) continue;
        const host = internalHostOf(refused);
        this.report.add(
          'peer_address_refused',
          startReportName(
            `connection ${peer.id} of agent ${peer.agentId}, ` +
              (host ? `host ${shownHost(host)}` : 'not a web address'),
            peer.cardSnapshot?.name,
          ),
        );
      }
    } catch (e) {
      this.logger.warn(
        'The addresses of outside agents could not be checked at start: ' +
          (e instanceof Error ? e.constructor.name : 'unknown error'),
      );
    }
  }

  /** The first of the two addresses the rule would refuse, or null. */
  private async refusedAddressOf(
    peer: Awaited<ReturnType<IPeerGateway['listExternal']>>[number],
    policy: Awaited<ReturnType<OutsideAddressService['policy']>>,
  ): Promise<string | null> {
    if (await this.outside.shapeRefusal(peer.cardUrl, policy)) {
      return peer.cardUrl;
    }
    const iface = selectCallableInterface(peer.cardSnapshot)?.iface.url;
    if (!iface) return null;
    const judge = await this.outside.judgeOf(peer.cardUrl);
    return judge.shapeRefusal(iface) ? iface : null;
  }
}
