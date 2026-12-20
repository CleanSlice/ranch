// @kubernetes/client-node is ESM-only: a stand-in that loads one cluster,
// so the spec can see what the helper does to it.
jest.mock('@kubernetes/client-node', () => ({
  KubeConfig: class {
    clusters: Array<{ name: string; server: string; skipTLSVerify?: boolean }> =
      [];
    loadFromDefault(): void {
      this.clusters = [
        { name: 'here', server: 'https://cluster.example.com:6443' },
        { name: 'other', server: 'https://other.example.com:6443' },
      ];
    }
    getCurrentCluster() {
      return this.clusters[0];
    }
  },
}));

import {
  kubeInsecureAsked,
  kubeInsecureForLocalRun,
  loadKubeConfig,
} from './kubeConfig';

/**
 * RANCH-79, K6. Whether the API checks the certificate of the cluster it
 * hands its own credential to is not a setting anybody can write: it is the
 * environment of a run from source, and nothing in a released build.
 */
const RELEASED = { RANCH_VERSION: '0.3.180' };

describe('kubeInsecureForLocalRun', () => {
  it('is on for a run from source that asks for it', () => {
    expect(kubeInsecureForLocalRun({ KUBE_INSECURE: 'true' })).toBe(true);
    expect(kubeInsecureForLocalRun({ KUBE_INSECURE: ' TRUE ' })).toBe(true);
  });

  it('is off when nobody asks', () => {
    expect(kubeInsecureForLocalRun({})).toBe(false);
    expect(kubeInsecureForLocalRun({ KUBE_INSECURE: 'false' })).toBe(false);
    expect(kubeInsecureForLocalRun({ KUBE_INSECURE: '1' })).toBe(false);
  });

  it.each(['0.3.180', 'dev'])(
    'is off in a released build (%s), whatever the environment asks',
    (version) => {
      const env = { RANCH_VERSION: version, KUBE_INSECURE: 'true' };
      expect(kubeInsecureForLocalRun(env)).toBe(false);
      // It was asked for all the same: that is what the start report says.
      expect(kubeInsecureAsked(env)).toBe(true);
    },
  );
});

describe('loadKubeConfig', () => {
  it('checks the certificate of the cluster by default', () => {
    const kc = loadKubeConfig({});
    expect(kc.clusters.every((c) => !c.skipTLSVerify)).toBe(true);
  });

  it('skips the check for the current cluster of a run from source that asks', () => {
    const kc = loadKubeConfig({ KUBE_INSECURE: 'true' });
    expect(kc.clusters.map((c) => [c.name, Boolean(c.skipTLSVerify)])).toEqual([
      ['here', true],
      ['other', false],
    ]);
  });

  it('checks it in a released build even when the environment asks', () => {
    const kc = loadKubeConfig({ ...RELEASED, KUBE_INSECURE: 'true' });
    expect(kc.clusters.every((c) => !c.skipTLSVerify)).toBe(true);
  });
});
