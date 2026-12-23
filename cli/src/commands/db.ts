import { defineCommand } from "citty";
import { consola } from "consola";
import { join } from "node:path";
import { ensureRanchRoot } from "../utils/setup";
import { runOrThrow, tryRun } from "../utils/exec";

export const VALID_DB_ACTIONS = ["start", "stop", "reset", "studio"] as const;

export function isValidDbAction(action: string): boolean {
  return (VALID_DB_ACTIONS as readonly string[]).includes(action);
}

export const dbCommand = defineCommand({
  meta: {
    name: "db",
    description: "Manage local Postgres (start | stop | reset | studio)",
  },
  args: {
    action: {
      type: "positional",
      required: true,
      description: "start | stop | reset | studio",
    },
  },
  async run({ args }) {
    if (!isValidDbAction(args.action)) {
      consola.error(`Unknown action: ${args.action}. Use ${VALID_DB_ACTIONS.join(" | ")}.`);
      process.exit(1);
    }

    const root = await ensureRanchRoot();
    const apiDir = join(root, "api");

    switch (args.action) {
      case "start": {
        consola.start("Starting Postgres...");
        await runOrThrow("docker", ["compose", "up", "-d"], { cwd: apiDir });
        consola.success("Postgres is up.");
        break;
      }
      case "stop": {
        consola.start("Stopping Postgres...");
        await tryRun("docker", ["compose", "down"], { cwd: apiDir });
        consola.success("Postgres stopped.");
        break;
      }
      case "reset": {
        consola.warn("Resetting Postgres (data will be destroyed)...");
        await runOrThrow("docker", ["compose", "down", "-v"], { cwd: apiDir });
        consola.success("Postgres reset.");
        break;
      }
      case "studio": {
        consola.start("Opening Prisma Studio...");
        await runOrThrow("bun", ["run", "studio"], { cwd: apiDir });
        break;
      }
    }
  },
});
