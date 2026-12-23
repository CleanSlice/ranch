import { execSync } from "node:child_process";
import { consola } from "consola";

// Ports opened by `ranch dev` locally: api/.env PORT (3333) and the two
// `nuxt dev --port` values in app/ and admin/package.json.
export const DEV_PORTS = [
  { port: 3333, name: "api" },
  { port: 3000, name: "app" },
  { port: 3001, name: "admin" },
] as const;

export const DEV_PORT_NUMBERS: readonly number[] = DEV_PORTS.map((entry) => entry.port);

export function freePorts(ports: readonly number[]): void {
  for (const port of ports) {
    try {
      const out = execSync(`lsof -ti :${port}`, { stdio: ["ignore", "pipe", "ignore"] })
        .toString()
        .trim();
      if (!out) continue;
      const pids = out.split("\n").filter(Boolean);
      for (const pid of pids) {
        consola.info(`Killing process on port ${port} (PID ${pid})`);
        try {
          execSync(`kill -9 ${pid}`, { stdio: "ignore" });
        } catch {}
      }
    } catch {}
  }
}
