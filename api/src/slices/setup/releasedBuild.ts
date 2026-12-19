/**
 * Whether this process runs from a built image, as opposed to a checkout
 * (RANCH-79).
 *
 * The rule is the baked version. `api/Dockerfile` sets `RANCH_VERSION` in the
 * final image, to the release's version or to `dev` when an image is built by
 * hand without one; `bun run start:dev` has none. Any value counts, `dev`
 * included: an image somebody built and deployed is held to the rules of a
 * deployment whether or not it was given a version.
 *
 * `NODE_ENV` cannot say it: production runs with `NODE_ENV=dev`.
 *
 * Swagger generation (`src/generate-swagger.ts`) and the console image builds
 * boot the module graph in a build stage that has no `RANCH_VERSION`, so they
 * are a run from source and nothing a released build refuses stops them.
 *
 * Start-up rules that differ between the two ask this function and nothing
 * else. `isLocalInstall` (rancher slice) is its inverse.
 */
export function isReleasedBuild(env: {
  RANCH_VERSION?: string | undefined;
}): boolean {
  return Boolean(env.RANCH_VERSION?.trim());
}
