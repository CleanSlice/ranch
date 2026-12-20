import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { StartReportService } from '#/setup/startChecks/startReport.service';
import {
  KUBE_INSECURE_ENV,
  kubeInsecureAsked,
  kubeInsecureForLocalRun,
} from '#/setup/kube/kubeInsecure';
import { ISettingGateway } from './setting.gateway';

/** The stored setting that used to switch the certificate check off. */
export const RETIRED_KUBE_SETTING = {
  group: 'infrastructure',
  name: 'kube_skip_tls_verify',
} as const;

/** The variable that used to let agents be connected on private addresses. */
export const RETIRED_PEER_SWITCH_ENV = 'A2A_ALLOW_PRIVATE_PEERS';

type Env = Record<string, string | undefined>;

/**
 * Says at start which switches this installation still has on that are no
 * longer read, or are read only by a run from source (RANCH-79, K6 and K7).
 *
 * - `KUBE_INSECURE=true` in a released build: not honoured. The certificate
 *   of the cluster API is checked, and the line names how a cluster with
 *   its own certificate authority is given it.
 * - `KUBE_INSECURE=true` in a run from source: honoured, and named, so a
 *   check that is off is never off silently.
 * - the stored setting `infrastructure.kube_skip_tls_verify` set to true:
 *   nothing reads it. An installation that relied on it may now fail its
 *   cluster calls, so the Owner is told why before looking for it.
 * - `A2A_ALLOW_PRIVATE_PEERS` set: nothing reads it; the Owner's internal
 *   host list is the exception that is left.
 *
 * None of these stops a start: a refused start is an outage for an
 * installation that upgrades. Reads one settings row and writes nothing;
 * the stored row stays until the Owner removes it, which is also how the
 * line goes away.
 */
@Injectable()
export class RetiredSwitchStartCheckService implements OnApplicationBootstrap {
  private readonly logger = new Logger(RetiredSwitchStartCheckService.name);

  constructor(
    private readonly settings: ISettingGateway,
    private readonly report: StartReportService,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    await this.check(process.env);
  }

  async check(env: Env): Promise<void> {
    // What the environment shows needs no database, and is said first.
    if (kubeInsecureForLocalRun(env)) {
      this.report.add('cluster_certificate_check_off', KUBE_INSECURE_ENV);
    } else if (kubeInsecureAsked(env)) {
      this.report.add(
        'cluster_certificate_switch_not_honoured',
        KUBE_INSECURE_ENV,
      );
    }
    if ((env[RETIRED_PEER_SWITCH_ENV] ?? '').trim()) {
      this.report.add('peer_switch_removed', RETIRED_PEER_SWITCH_ENV);
    }

    try {
      const row = await this.settings.findByKey(
        RETIRED_KUBE_SETTING.group,
        RETIRED_KUBE_SETTING.name,
      );
      const value = typeof row?.value === 'string' ? row.value : '';
      if (value.trim().toLowerCase() === 'true') {
        this.report.add(
          'cluster_certificate_setting_retired',
          `${RETIRED_KUBE_SETTING.group}.${RETIRED_KUBE_SETTING.name}`,
        );
      }
    } catch (e) {
      this.logger.warn(
        'The retired certificate setting could not be read at start: ' +
          (e instanceof Error ? e.constructor.name : 'unknown error'),
      );
    }
  }
}
