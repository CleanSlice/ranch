import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import {
  StartReportService,
  startReportName,
} from '#/setup/startChecks/startReport.service';
import { shownHost } from '#/setup/remoteText';
import { OutsideAddressService, internalHostOf } from '#/setup/outsideAddress';
import { IMcpServerGateway } from './mcpServer.gateway';
import { HIDDEN_TOOLS_KEY, HiddenToolsService } from './hiddenTools';

/**
 * Says at start which registered tool servers have an address the
 * outside-address rule does not accept (RANCH-79).
 *
 * The rule is asked when an address is saved or changed, and when the API
 * itself calls it (the probe, the sign-in). A row stored before the rule is
 * neither rewritten nor withheld: it is still handed to the agents that
 * have it, because taking tools away from running agents on an upgrade is
 * an outage. So the Owner is told instead, row by row, with the host that
 * would have to be on the internal host list if it is the installation's
 * own.
 *
 * Only what can be told without the network (scheme, credentials, the host
 * as written, the list): resolving every stored host at start would slow
 * the start and fail on a network blip. A line names the row by its id and
 * the host, never the address: a path or a query can carry a secret. The
 * row's name is typed by an Admin or read out of a template's manifest: it
 * comes last, quoted and short.
 *
 * It waits for the list to be seeded, without holding the start: the
 * built-in rows are refused by the rule as they are, and are on the list a
 * moment later. Reads rows and writes nothing; a failure is logged and
 * stops nothing.
 */
@Injectable()
export class McpServerStartCheckService implements OnApplicationBootstrap {
  private readonly logger = new Logger(McpServerStartCheckService.name);

  constructor(
    private readonly servers: IMcpServerGateway,
    private readonly outside: OutsideAddressService,
    private readonly report: StartReportService,
    private readonly hiddenTools: HiddenToolsService,
  ) {}

  onApplicationBootstrap(): void {
    // The seeder that retires a built-in writes the hidden list before it
    // seeds the host list, so both are settled once the latter is.
    void this.outside
      .whenSeeded()
      .then(() => Promise.all([this.check(), this.checkHiddenTools()]));
  }

  /**
   * Says that tools are hidden from every agent (RANCH-120): the Owner did
   * not write that setting, a start did, for a built-in server that had been
   * switched off. Named by the key and the tools, for as long as it hides
   * anything.
   */
  async checkHiddenTools(): Promise<void> {
    try {
      const hidden = await this.hiddenTools.names();
      if (hidden.length === 0) return;
      this.report.add(
        'tools_hidden_from_agents',
        `${HIDDEN_TOOLS_KEY}: ${hidden.join(', ')}`,
      );
    } catch (e) {
      this.logger.warn(
        'The tools hidden from agents could not be read at start: ' +
          (e instanceof Error ? e.constructor.name : 'unknown error'),
      );
    }
  }

  async check(): Promise<void> {
    try {
      const policy = await this.outside.policy();
      for (const server of await this.servers.findAll()) {
        const refusal = await this.outside.shapeRefusal(server.url, policy);
        if (!refusal) continue;
        const host = internalHostOf(server.url);
        this.report.add(
          'tool_server_address_refused',
          startReportName(
            `id ${server.id}, ` +
              (host ? `host ${shownHost(host)}` : 'not a web address'),
            server.name,
          ),
        );
      }
    } catch (e) {
      this.logger.warn(
        'The tool server addresses could not be checked at start: ' +
          (e instanceof Error ? e.constructor.name : 'unknown error'),
      );
    }
  }
}
