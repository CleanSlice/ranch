import { isReleasedBuild } from '../releasedBuild';

/**
 * Whether the certificate of the cluster API goes unchecked, as a function
 * of the environment and nothing else (RANCH-79, K6). Apart from the
 * cluster client, so a start check can ask without loading it; the rule
 * and its reasons are in `kubeConfig.ts`.
 */
export const KUBE_INSECURE_ENV = 'KUBE_INSECURE';

type Env = Record<string, string | undefined>;

/** Whether the environment asks for the check to be skipped. */
export function kubeInsecureAsked(env: Env = process.env): boolean {
  return (env[KUBE_INSECURE_ENV] ?? '').trim().toLowerCase() === 'true';
}

/** Whether it is skipped: asked for, and this is a run from source. */
export function kubeInsecureForLocalRun(env: Env = process.env): boolean {
  return kubeInsecureAsked(env) && !isReleasedBuild(env);
}
