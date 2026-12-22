import { KubeConfig } from '@kubernetes/client-node';
import {
  KUBE_INSECURE_ENV,
  kubeInsecureAsked,
  kubeInsecureForLocalRun,
} from './kubeInsecure';

/**
 * The cluster configuration every reader of the cluster API loads, and the
 * one place that can stop the API from checking the cluster's certificate
 * (RANCH-79, K6).
 *
 * With that check off, the API hands its cluster credential, and every
 * manifest it creates, to whoever answers at the cluster's address. It used
 * to be a stored setting: an Admin could write it through the settings
 * route or the assistant's tool, and a developer's `KUBE_INSECURE` was
 * copied into the settings table at first start and stayed there. It is
 * neither now. What is left is the environment of a run from source:
 *
 * - `KUBE_INSECURE=true` in a checkout (`bun run start:dev`, no baked
 *   `RANCH_VERSION`) skips the check for the current cluster, for a local
 *   cluster whose certificate nothing on the developer's machine trusts;
 * - a released build does not honour it, whatever the environment says, and
 *   says so in its start report (`RetiredSwitchStartCheckService`).
 *
 * A cluster with a certificate authority of its own is given that
 * authority instead: in a cluster `loadFromDefault()` reads the service
 * account's `ca.crt`, and the deploy recipes point `NODE_EXTRA_CA_CERTS` at
 * the same file; outside one, the kubeconfig carries
 * `certificate-authority-data`.
 */
export { KUBE_INSECURE_ENV, kubeInsecureAsked, kubeInsecureForLocalRun };

/**
 * The default cluster configuration (the kubeconfig of a developer's
 * machine, or the service account of a pod), with the certificate check of
 * its current cluster skipped only where `kubeInsecureForLocalRun` allows.
 */
export function loadKubeConfig(
  env: Record<string, string | undefined> = process.env,
): KubeConfig {
  const kc = new KubeConfig();
  kc.loadFromDefault();
  if (kubeInsecureForLocalRun(env)) {
    const current = kc.getCurrentCluster();
    if (current) {
      kc.clusters = kc.clusters.map((c) =>
        c.name === current.name ? { ...c, skipTLSVerify: true } : c,
      );
    }
  }
  return kc;
}
