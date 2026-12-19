import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { StartReportService } from '#/setup/startChecks/startReport.service';
import { ApiKeyService } from './apiKey.service';

/**
 * Says at start which API keys the issuer rule would not issue today
 * (RANCH-79).
 *
 * Until this rule any Admin was issued any key, and a key is not held to
 * the agents of the account that issued it. The rule is asked when a key
 * is made and never when one is used: no migration can tell a key an
 * integration depends on from one that is too wide, and revoking either
 * would be an outage on upgrade. So every key keeps working, and the ones
 * that could not be issued today are named to the Owner, who decides:
 *
 * - `api_key_admin_scope_not_owner`: an administrator scope on a key the
 *   Owner did not issue;
 * - `api_key_issuer_refused_today`: any other key whose issuer is gone,
 *   disabled, below Admin, or does not reach every agent.
 *
 * A line names the key by its label and id, which is what the Owner passes
 * to `revoke_api_key`. It reads rows and writes nothing. A failure here is
 * logged and never stops the start.
 */
@Injectable()
export class ApiKeyStartCheckService implements OnApplicationBootstrap {
  private readonly logger = new Logger(ApiKeyStartCheckService.name);

  constructor(
    private readonly keys: ApiKeyService,
    private readonly report: StartReportService,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    try {
      for (const { key, why } of await this.keys.outsideTheRule()) {
        this.report.add(
          why === 'scope'
            ? 'api_key_admin_scope_not_owner'
            : 'api_key_issuer_refused_today',
          `${key.name} (id ${key.id})`,
        );
      }
    } catch (e) {
      this.logger.warn(
        'The API keys could not be checked at start: ' +
          (e instanceof Error ? e.constructor.name : 'unknown error'),
      );
    }
  }
}
