/**
 * Whether a `--no-<name>` switch was given.
 *
 * citty reads `--no-test` as "set `test` to false": it never sets a key called
 * `no-test`. The commands used to declare the argument as `"no-test"` and read
 * `args["no-test"]`, which was therefore always undefined, so `--no-test`,
 * `--no-k3d` and `--no-install` did nothing (RANCH-30). They are now declared
 * by their positive name with a default of true, and read here.
 *
 * The `no-<name>: true` form is still honoured: `ranch up` passes it when it
 * hands its arguments to `dev`.
 */
export function isSwitchedOff(args: Record<string, unknown>, name: string): boolean {
  return args[name] === false || args[`no-${name}`] === true;
}
