import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { StartReportService } from '#/setup/startChecks/startReport.service';
import { IIntegrationGateway } from './integration.gateway';
import { IntegrationOwnerService } from './integrationOwner.service';

/**
 * Says at start which connected integration accounts no agent uses any more
 * (RANCH-79).
 *
 * A row counts only while the account that connected it is a live Owner or
 * Admin (`IntegrationOwnerService`). When that stops being true the runtime
 * is answered as if the service had never been connected, and the first
 * start on this rule may find such rows in an installation that worked the
 * day before. So each one is named in the start report: the service, the
 * account key and the row's id, which is what the Owner passes to
 * `delete_integration_account` to clear it with its stored credential.
 *
 * It reads rows and writes nothing. A failure here is logged and never
 * stops the start.
 */
@Injectable()
export class IntegrationStartCheckService implements OnApplicationBootstrap {
  private readonly logger = new Logger(IntegrationStartCheckService.name);

  constructor(
    private readonly gateway: IIntegrationGateway,
    private readonly owners: IntegrationOwnerService,
    private readonly report: StartReportService,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    try {
      const connected = (await this.gateway.findGlobal()).filter(
        (account) => account.status === 'connected',
      );
      const used = new Set(
        (await this.owners.usableRows(connected)).map((account) => account.id),
      );
      for (const account of connected) {
        if (used.has(account.id)) continue;
        this.report.add(
          'integration_owner_not_operator',
          `${account.service}:${account.accountKey} (id ${account.id})`,
        );
      }
    } catch (e) {
      this.logger.warn(
        'The integration accounts could not be checked at start: ' +
          (e instanceof Error ? e.constructor.name : 'unknown error'),
      );
    }
  }
}
