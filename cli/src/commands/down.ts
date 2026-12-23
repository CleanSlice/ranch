import { defineCommand } from "citty";
import { consola } from "consola";
import { join } from "node:path";
import { ensureRanchRoot } from "../utils/setup";
import { tryRun } from "../utils/exec";
import { DEV_PORT_NUMBERS, freePorts } from "../utils/ports";

export const downCommand = defineCommand({
  meta: {
    name: "down",
    description: "Stop all dev services and free ports",
  },
  async run() {
    const root = await ensureRanchRoot();

    consola.start("Freeing dev ports...");
    freePorts(DEV_PORT_NUMBERS);

    consola.start("Stopping docker compose (api and LightRAG)...");
    await tryRun("docker", ["compose", "-f", "api/docker-compose.yml", "--profile", "rag", "down"], { cwd: root });

    consola.start("Stopping k3d cluster ranch...");
    await tryRun("k3d", ["cluster", "stop", "ranch"]);

    consola.success("All services stopped.");
  },
});
