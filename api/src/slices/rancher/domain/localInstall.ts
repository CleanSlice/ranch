import { isReleasedBuild } from '#/setup/releasedBuild';

/**
 * Whether this API is a local install: started from a checkout on somebody's
 * machine, beside the services `api/docker-compose.yml` brings up (RANCH-31).
 *
 * The setup page asks, because only a local install has the bundled storage
 * to offer. The answer is the API's and never the browser's: a deployed
 * console can be opened on `localhost` through a tunnel.
 *
 * The rule is the absence of a baked version. A built image always carries
 * `RANCH_VERSION`; `bun run start:dev`, which is what `ranch dev` runs, has
 * none. `NODE_ENV` cannot say it: production runs with `NODE_ENV=dev`. It is
 * the inverse of `isReleasedBuild` (`setup/releasedBuild.ts`), which holds the
 * rule.
 */
export function isLocalInstall(env: {
  RANCH_VERSION?: string | undefined;
}): boolean {
  return !isReleasedBuild(env);
}
