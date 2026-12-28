import { defineCommand } from "citty";
import { consola } from "consola";
import { printBanner } from "../utils/banner";
import { ensureGlobalBinOnPath } from "../utils/pathSetup";
import { ensureRanchRoot } from "../utils/setup";
import { run } from "../utils/exec";
import { freePorts } from "../utils/ports";
import {
  KUBECONFIG_LOCAL,
  ensureArgo,
  ensureK3dInstalled,
  ensureK3dNetwork,
  ensureK3dRunning,
  ensureRuntimeImage,
} from "../utils/k3d";
import { k3dDevEnv, readApiEnv, warnIfHostAliasMissing } from "../utils/localEnv";
import { ensurePortForwards } from "../utils/port-forward";
import { ensureDepsInstalled } from "../utils/deps";
import { ensureDockerRunning } from "../utils/docker";
import { ensureBrowserPoolImage } from "../utils/ghcr";
import { maybeUpdatePlatform } from "../utils/platform-update";
import { isSwitchedOff } from "../utils/flags";

export const VALID_DEV_TARGETS = ["api", "app", "admin"] as const;

export function isValidDevTarget(target: string): boolean {
  return (VALID_DEV_TARGETS as readonly string[]).includes(target);
}

export const devCommand = defineCommand({
  meta: {
    name: "dev",
    description: "Start dev servers (api + app + admin, or one of them)",
  },
  args: {
    target: {
      type: "positional",
      required: false,
      description: "Optional: api | app | admin",
    },
    // Declared by their positive name: citty turns `--no-k3d` into
    // `k3d: false`, and never sets a key called "no-k3d" (see utils/flags).
    k3d: {
      type: "boolean",
      default: true,
      description: "Skip the local k3d cluster and the knowledge stack",
    },
    install: {
      type: "boolean",
      default: true,
      description: "Skip the dependency freshness check",
    },
    test: {
      type: "boolean",
      default: true,
      description: "Skip the tests that run before the start",
    },
  },
  async run({ args }) {
    const target = args.target;
    if (target && !isValidDevTarget(target)) {
      consola.error(`Unknown target: ${target}. Use ${VALID_DEV_TARGETS.join(" | ")}.`);
      process.exit(1);
    }

    printBanner({ start: true, target });
    ensureGlobalBinOnPath();

    const root = await ensureRanchRoot();

    await maybeUpdatePlatform(root);

    const needsDocker = !target || target === "api";
    const needsK3d = !isSwitchedOff(args, "k3d") && needsDocker;
    if (needsDocker) {
      ensureDockerRunning();
      if (needsK3d) {
        // Fail before any image pull — compose needs k3d-ranch, which k3d creates.
        ensureK3dInstalled();
      } else {
        ensureK3dNetwork({ createIfMissing: true });
      }
      await ensureBrowserPoolImage(root);
    }

    if (!isSwitchedOff(args, "install")) {
      await ensureDepsInstalled(root);
    }

    // Pre-flight tests — fail fast before booting k3d / port-forwards /
    // turbo. We honour the same --filter as `dev` so `ranch dev api` only
    // exercises api tests. Skip with `--no-test` when you just need the
    // server up (e.g. mid-debug, or when other workspaces are red).
    if (!isSwitchedOff(args, "test")) {
      const testArgs = ["run", "turbo", "test"];
      if (target) testArgs.push(`--filter=${target}`);
      consola.start(target ? `Testing ${target}...` : "Testing api + app + admin...");
      const testCode = await run("bun", testArgs, { cwd: root });
      if (testCode !== 0) {
        consola.error(
          "Tests failed — refusing to start dev. Re-run with --no-test to bypass.",
        );
        process.exit(testCode);
      }
      consola.success("Tests passed");
    }

    // The ports the dev scripts really open: console 3000, admin panel 3001,
    // API 3333 (PORT in api/.env).
    freePorts([3000, 3001, 3333]);

    const turboArgs = ["run", "turbo", "dev"];
    if (target) {
      turboArgs.push(`--filter=${target}`);
    }

    let devEnv: Record<string, string> = {};
    if (needsK3d) {
      const clusterReady = await ensureK3dRunning(root);
      ensureK3dNetwork();
      if (clusterReady && (await ensureArgo())) {
        ensurePortForwards([
          { label: "Argo Workflows", namespace: "argo", service: "argo-workflows-server", port: 2746 },
        ]);
      }
      const runtimeImageReady = clusterReady && (await ensureRuntimeImage());
      await warnIfHostAliasMissing();
      devEnv = k3dDevEnv(readApiEnv(root), process.env, KUBECONFIG_LOCAL, runtimeImageReady);
      consola.start("Starting LightRAG stack (Ollama + Postgres + LightRAG)...");
      await run("docker", ["compose", "-f", "api/docker-compose.yml", "--profile", "rag", "up", "-d"], { cwd: root });
    }

    if (target) {
      consola.start(`Starting ${target} (dev)...`);
    } else {
      consola.start("Starting api + app + admin (dev)...");
    }

    const code = await run("bun", turboArgs, { cwd: root, env: devEnv });
    process.exit(code);
  },
});
