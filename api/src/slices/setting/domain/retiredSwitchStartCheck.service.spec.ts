import { Logger } from '@nestjs/common';
import {
  START_REPORT_KINDS,
  StartReportService,
} from '#/setup/startChecks/startReport.service';
import { RetiredSwitchStartCheckService } from './retiredSwitchStartCheck.service';
import type { ISettingGateway } from './setting.gateway';

/**
 * RANCH-79, K6 and K7. Two switches stopped being read: the one that turned
 * off the check of the cluster API's certificate (a stored setting, and
 * `KUBE_INSECURE` in a released build) and the one that let agents be
 * connected on private addresses (`A2A_ALLOW_PRIVATE_PEERS`). An
 * installation that had one on is told at start, in words, and keeps
 * running.
 */
const RELEASED = { RANCH_VERSION: '0.3.181' };

function harness(stored: string | null | Error = null) {
  const report = new StartReportService();
  const findByKey = jest.fn((group: string, name: string) => {
    if (stored instanceof Error) return Promise.reject(stored);
    return Promise.resolve(
      stored === null ? null : { group, name, value: stored },
    );
  });
  const check = new RetiredSwitchStartCheckService(
    { findByKey } as unknown as ISettingGateway,
    report,
  );
  const said = () => report.read().lines.map((l) => [l.kind, l.name]);
  return { check, report, said, findByKey };
}

beforeEach(() => {
  jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => {});
});
afterEach(() => {
  jest.restoreAllMocks();
});

describe('RetiredSwitchStartCheckService: KUBE_INSECURE', () => {
  it('says nothing when nobody asks', async () => {
    const { check, said } = harness();

    await check.check({ ...RELEASED });
    await check.check({ ...RELEASED, KUBE_INSECURE: 'false' });

    expect(said()).toEqual([]);
  });

  it('tells a released build that the variable is not honoured, and names the certificate setting', async () => {
    const { check, report } = harness();

    await check.check({ ...RELEASED, KUBE_INSECURE: 'true' });

    const [line] = report.read().lines;
    expect([line.kind, line.name]).toEqual([
      'cluster_certificate_switch_not_honoured',
      'KUBE_INSECURE',
    ]);
    expect(line.text).toContain('NODE_EXTRA_CA_CERTS');
    expect(line.text).toContain('does not honour');
  });

  it('names the switch when a run from source has it on', async () => {
    const { check, report } = harness();

    await check.check({ KUBE_INSECURE: 'true' });

    const [line] = report.read().lines;
    expect([line.kind, line.name]).toEqual([
      'cluster_certificate_check_off',
      'KUBE_INSECURE',
    ]);
    expect(line.text).toContain('not check');
  });
});

describe('RetiredSwitchStartCheckService: the stored setting', () => {
  it.each(['true', ' TRUE '])(
    'tells the Owner of a stored %s that is no longer read',
    async (value) => {
      const { check, report, findByKey } = harness(value);

      await check.check({ ...RELEASED });

      expect(findByKey).toHaveBeenCalledWith(
        'infrastructure',
        'kube_skip_tls_verify',
      );
      const [line] = report.read().lines;
      expect([line.kind, line.name]).toEqual([
        'cluster_certificate_setting_retired',
        'infrastructure.kube_skip_tls_verify',
      ]);
      expect(line.text).toContain('NODE_EXTRA_CA_CERTS');
      expect(line.text).toContain('delete_setting');
    },
  );

  it.each(['false', '', '1'])(
    'says nothing of a stored «%s»',
    async (value) => {
      const { check, said } = harness(value);

      await check.check({ ...RELEASED });

      expect(said()).toEqual([]);
    },
  );

  it('still says what the environment shows when the settings cannot be read', async () => {
    const { check, said } = harness(new Error('database is away'));

    await expect(
      check.check({ ...RELEASED, KUBE_INSECURE: 'true' }),
    ).resolves.toBeUndefined();

    expect(said()).toEqual([
      ['cluster_certificate_switch_not_honoured', 'KUBE_INSECURE'],
    ]);
  });
});

describe('RetiredSwitchStartCheckService: A2A_ALLOW_PRIVATE_PEERS', () => {
  it.each([{ ...RELEASED }, {}])(
    'tells an installation that still sets it that nothing reads it',
    async (env) => {
      const { check, report } = harness();

      await check.check({ ...env, A2A_ALLOW_PRIVATE_PEERS: 'true' });

      const [line] = report.read().lines;
      expect([line.kind, line.name]).toEqual([
        'peer_switch_removed',
        'A2A_ALLOW_PRIVATE_PEERS',
      ]);
      expect(line.text).toContain('Internal hosts');
    },
  );

  it('says nothing when it is not set', async () => {
    const { check, said } = harness();

    await check.check({ ...RELEASED, A2A_ALLOW_PRIVATE_PEERS: '' });

    expect(said()).toEqual([]);
  });
});

describe('the sentences of the retired switches', () => {
  it('never tell anybody to switch the check off', () => {
    for (const kind of [
      'cluster_certificate_switch_not_honoured',
      'cluster_certificate_check_off',
      'cluster_certificate_setting_retired',
    ] as const) {
      expect(START_REPORT_KINDS[kind]).not.toMatch(/set KUBE_INSECURE/i);
    }
  });
});
