import { execSync, spawn, spawnSync } from "node:child_process";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { consola } from "consola";
import { hasBinary } from "./bin";
import { run } from "./exec";

// `k3d cluster create --wait` pulls the k3s images on a first run, so it gets
// minutes, not the 90 s a `cluster start` gets.
const START_TIMEOUT_MS = 90_000;
const CREATE_TIMEOUT_MS = 300_000;
const READY_POLL_MS = 2_000;
// How long the cluster's API server may take to answer once its containers run.
const API_READY_TIMEOUT_MS = 60_000;

const CLUSTER = "ranch";
const CLUSTER_NODE = `k3d-${CLUSTER}-server-0`;
/** What an agent runs on unless its template names another image. The API's default. */
export const RUNTIME_IMAGE = "ghcr.io/cleanslice/runtime:latest";
export const K3D_NETWORK = "k3d-ranch";
export const KUBECONFIG_LOCAL = join(homedir(), ".kube", "ranch-local.yaml");

// The chart and flags of k8s/local/up.sh. Keep the two in step.
const ARGO_NAMESPACE = "argo";
const ARGO_RELEASE = "argo-workflows";
const ARGO_CHART_VERSION = "0.41.1";

export function k3dInstallHint(platform = process.platform): string {
  if (platform === "win32") {
    return "winget install -e --id k3d.k3d\n   or: choco install k3d\n   or: scoop install k3d";
  }
  if (platform === "darwin") {
    return "brew install k3d";
  }
  return "curl -s https://raw.githubusercontent.com/k3d-io/k3d/main/install.sh | bash";
}

export function helmInstallHint(platform = process.platform): string {
  if (platform === "win32") {
    return "winget install -e --id Helm.Helm\n   or: choco install kubernetes-helm\n   or: scoop install helm";
  }
  if (platform === "darwin") {
    return "brew install helm";
  }
  return "curl -fsSL https://raw.githubusercontent.com/helm/helm/main/scripts/get-helm-3 | bash";
}

export function ensureK3dInstalled(): void {
  if (hasBinary("k3d")) return;
  consola.error(
    `k3d is not installed. compose needs the ${K3D_NETWORK} docker network that k3d creates — install it before ranch pulls any images.\n\nInstall:\n  ${k3dInstallHint()}\n\nThen re-run \`ranch dev\` (it creates the cluster).`,
  );
  process.exit(1);
}

export function k3dNetworkExists(): boolean {
  const result = spawnSync("docker", ["network", "inspect", K3D_NETWORK], {
    stdio: "ignore",
    windowsHide: true,
  });
  return result.status === 0;
}

export function ensureK3dNetwork(opts: { createIfMissing?: boolean } = {}): void {
  if (k3dNetworkExists()) return;
  if (opts.createIfMissing) {
    consola.start(`Creating docker network ${K3D_NETWORK}...`);
    const created = spawnSync("docker", ["network", "create", K3D_NETWORK], {
      encoding: "utf8",
      windowsHide: true,
    });
    if (created.status === 0 && k3dNetworkExists()) {
      consola.success(`Created ${K3D_NETWORK} (no k3d cluster)`);
      return;
    }
  }
  consola.error(
    `Docker network ${K3D_NETWORK} is missing. Install k3d and re-run \`ranch dev\`, or pass --no-k3d to create a dummy network.\n\nInstall:\n  ${k3dInstallHint()}`,
  );
  process.exit(1);
}

type ClusterState = "running" | "stopped" | "missing";

function clusterState(): ClusterState {
  try {
    const out = execSync(`k3d cluster list -o json`, {
      stdio: ["ignore", "pipe", "ignore"],
    }).toString();
    const list = JSON.parse(out) as Array<{
      name: string;
      serversRunning: number;
      serversCount: number;
    }>;
    const found = list.find((c) => c.name === CLUSTER);
    if (!found) return "missing";
    if (found.serversRunning === 0) return "stopped";
    if (!allNodesRunning()) return "stopped";
    return "running";
  } catch {
    return "missing";
  }
}

function allNodesRunning(): boolean {
  try {
    const out = execSync(
      `docker ps -a --filter "label=k3d.cluster=${CLUSTER}" --format "{{.State}}|{{.Label \\"k3d.role\\"}}"`,
      { stdio: ["ignore", "pipe", "ignore"] },
    ).toString();
    const nodes = out
      .trim()
      .split("\n")
      .filter(Boolean)
      .map((line) => {
        const [state, role] = line.split("|");
        return { state, role };
      });
    const runtimeRoles = new Set(["server", "agent", "loadbalancer"]);
    const runtimeNodes = nodes.filter((n) => n.role && runtimeRoles.has(n.role));
    if (runtimeNodes.length === 0) return false;
    return runtimeNodes.every((n) => n.state === "running");
  } catch {
    return false;
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

/**
 * Runs a k3d command to its end. It used to be killed the moment the node
 * containers ran, which for `cluster create --wait` was before k3d had made
 * the load balancer, mapped the API port and written the kubeconfig: the
 * cluster then answered nowhere and `ranch dev` still called it running
 * (RANCH-58). Only a command that outlives `timeoutMs` is stopped.
 */
async function runToEnd(
  cmd: string,
  args: string[],
  timeoutMs: number,
): Promise<"ready" | "exited" | "timeout"> {
  const child = spawn(cmd, args, { stdio: "inherit", shell: false });

  const exitPromise = new Promise<"exited">((resolve) => {
    child.on("exit", () => resolve("exited"));
    child.on("error", () => resolve("exited"));
  });

  const timedOut = await Promise.race([
    exitPromise.then(() => false),
    sleep(timeoutMs).then(() => true),
  ]);
  if (timedOut && child.exitCode === null) {
    try {
      child.kill("SIGTERM");
    } catch {}
  }

  // A start whose containers came up may still need a moment to be listed so.
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    if (clusterState() === "running") return "ready";
    await sleep(READY_POLL_MS);
  }
  return timedOut ? "timeout" : "exited";
}

interface KubectlResult {
  ok: boolean;
  output: string;
}

function kubectl(args: string[], timeoutMs = 30_000): KubectlResult {
  const result = spawnSync("kubectl", args, {
    env: { ...process.env, KUBECONFIG: KUBECONFIG_LOCAL },
    encoding: "utf8",
    timeout: timeoutMs,
    windowsHide: true,
  });
  const output = `${result.stdout ?? ""}${result.stderr ?? ""}`.trim();
  return { ok: result.status === 0, output };
}

function lastLine(text: string): string {
  return text.split("\n").filter(Boolean).pop() ?? "";
}

/** Rewrites ranch-local.yaml from k3d. Every start: a file lost or stale since
 *  the cluster was made is the commonest reason the api cannot see pods. */
function writeKubeconfig(): boolean {
  try {
    const kubeconfig = execSync(`k3d kubeconfig get ${CLUSTER}`, {
      stdio: ["ignore", "pipe", "pipe"],
    }).toString();
    mkdirSync(dirname(KUBECONFIG_LOCAL), { recursive: true });
    writeFileSync(KUBECONFIG_LOCAL, kubeconfig);
    return true;
  } catch (err) {
    consola.error(
      `Could not write ${KUBECONFIG_LOCAL} from \`k3d kubeconfig get ${CLUSTER}\`: ${err instanceof Error ? lastLine(err.message) : String(err)}`,
    );
    return false;
  }
}

async function apiServerAnswers(): Promise<KubectlResult> {
  const deadline = Date.now() + API_READY_TIMEOUT_MS;
  let last: KubectlResult = { ok: false, output: "" };
  while (Date.now() < deadline) {
    last = kubectl(["get", "--raw=/readyz"], 10_000);
    if (last.ok) return last;
    await sleep(READY_POLL_MS);
  }
  return last;
}

/**
 * Namespaces, RBAC, the CoreDNS alias and the node label. Idempotent, so it
 * runs on every start rather than only when the cluster is created: a cluster
 * that was made by an older CLI, or whose first bootstrap ran before its API
 * server answered, is repaired instead of left without an `agents` namespace.
 * Failures are reported, not swallowed: each one is a reason no agent starts.
 */
function bootstrap(root: string): string[] {
  const failures: string[] = [];
  const step = (what: string, args: string[]) => {
    const res = kubectl(args);
    if (!res.ok) failures.push(`${what}: ${lastLine(res.output) || "failed"}`);
  };

  for (const ns of ["platform", "agents"]) {
    if (!kubectl(["get", "namespace", ns]).ok) {
      step(`namespace ${ns}`, ["create", "namespace", ns]);
    }
  }
  for (const rel of ["k8s/templates/rbac.yaml", "k8s/local/coredns-host-alias.yaml"]) {
    const file = join(root, rel);
    if (existsSync(file)) step(rel, ["apply", "-f", file]);
  }
  step("coredns restart", ["-n", "kube-system", "rollout", "restart", "deploy", "coredns"]);
  step("node label", ["label", "node", "--all", "node-role=agents", "--overwrite"]);
  return failures;
}

/**
 * Makes sure the `ranch` cluster exists, answers, and is ready for agents.
 * Returns whether it is: `false` means agents cannot start, and the reason
 * has been printed.
 */
export async function ensureK3dRunning(root: string): Promise<boolean> {
  ensureK3dInstalled();

  const state = clusterState();
  if (state === "stopped") {
    consola.start(`Starting k3d cluster ${CLUSTER}...`);
    const result = await runToEnd("k3d", ["cluster", "start", CLUSTER], START_TIMEOUT_MS);
    if (result !== "ready") {
      consola.warn(
        result === "timeout"
          ? `k3d cluster start hung past ${START_TIMEOUT_MS / 1000}s — checking the cluster anyway`
          : "k3d cluster start exited before the cluster was running — checking it anyway",
      );
    }
  } else if (state === "missing") {
    consola.start(`Creating k3d cluster ${CLUSTER}...`);
    const result = await runToEnd(
      "k3d",
      ["cluster", "create", CLUSTER, "--api-port", "6550", "--wait"],
      CREATE_TIMEOUT_MS,
    );
    if (result !== "ready") {
      consola.error(`k3d cluster create did not finish (${result}).`);
      return false;
    }
  }

  if (!hasBinary("kubectl")) {
    consola.warn(
      "kubectl not installed — the cluster cannot be checked or prepared, and agents will not start.",
    );
    return false;
  }
  if (!writeKubeconfig()) return false;

  const ready = await apiServerAnswers();
  if (!ready.ok) {
    consola.error(
      `k3d cluster ${CLUSTER} runs, but its API server does not answer (${lastLine(ready.output) || "no answer"}).\n` +
        `A cluster in this state is usually missing its load balancer or its API port. Agents cannot start on it.\n\n` +
        `Recreate it (it holds no Ranch data: agents live in PostgreSQL):\n  k3d cluster delete ${CLUSTER}\n  ranch dev`,
    );
    return false;
  }

  const failures = bootstrap(root);
  if (failures.length > 0) {
    consola.warn(`Cluster bootstrap left ${failures.length} step(s) undone:\n  ${failures.join("\n  ")}`);
  }
  consola.success(`k3d cluster ${CLUSTER}: ready (kubeconfig: ${KUBECONFIG_LOCAL})`);
  return true;
}

/**
 * Fetches the agent runtime into the cluster before the first agent needs it.
 * Pulled inside the node, because pods use the node's image store and not
 * Docker's. Runs on every start, which is also how a local install gets a
 * newer `latest`. Returns whether the image is there: only then may agents
 * start without asking the registry (see k3dDevEnv).
 */
export async function ensureRuntimeImage(): Promise<boolean> {
  consola.start(`Fetching the agent runtime (${RUNTIME_IMAGE})...`);
  const pulled = await run("docker", ["exec", CLUSTER_NODE, "crictl", "pull", RUNTIME_IMAGE]);
  if (pulled === 0) {
    consola.success("Agent runtime ready");
    return true;
  }
  const cached = spawnSync(
    "docker",
    ["exec", CLUSTER_NODE, "crictl", "inspecti", "-q", RUNTIME_IMAGE],
    { stdio: "ignore", windowsHide: true },
  );
  if (cached.status === 0) {
    consola.warn("The agent runtime could not be updated (see above). Agents run on the copy already in the cluster.");
    return true;
  }
  consola.warn(
    `The agent runtime could not be fetched (see above). The first agent will try again, and it needs access to ghcr.io.`,
  );
  return false;
}

/**
 * Argo Workflows is what turns an agent into a pod (WORKFLOW_PROVIDER=argo).
 * Installed into the cluster on first need, with the chart k8s/local/up.sh
 * uses. Without helm the CLI says how to get it: an agent then fails only
 * after its five-minute start deadline, so the earlier the better.
 */
export async function ensureArgo(): Promise<boolean> {
  if (kubectl(["-n", ARGO_NAMESPACE, "get", "deploy", `${ARGO_RELEASE}-server`]).ok) {
    return true;
  }
  if (!hasBinary("helm")) {
    consola.warn(
      `Argo Workflows is not installed in the cluster, and helm is not on PATH to install it. Agents will not start.\n\nInstall helm:\n  ${helmInstallHint()}\n\nThen re-run \`ranch dev\`.`,
    );
    return false;
  }

  consola.start(`Installing Argo Workflows ${ARGO_CHART_VERSION} into the cluster (first run only)...`);
  const env = { ...process.env, KUBECONFIG: KUBECONFIG_LOCAL };
  const helm = (args: string[]) =>
    spawnSync("helm", args, { env, stdio: "inherit", windowsHide: true }).status === 0;

  const ok =
    helm(["repo", "add", "argo", "https://argoproj.github.io/argo-helm", "--force-update"]) &&
    helm(["repo", "update"]) &&
    helm([
      "upgrade",
      "--install",
      ARGO_RELEASE,
      "argo/argo-workflows",
      "--namespace",
      ARGO_NAMESPACE,
      "--create-namespace",
      "--version",
      ARGO_CHART_VERSION,
      "--set",
      "server.secure=false",
      "--set",
      "server.extraArgs[0]=--auth-mode=server",
      "--wait",
      "--timeout",
      "5m",
    ]);
  if (!ok) {
    consola.error("Argo Workflows install failed (see helm output above). Agents will not start.");
    return false;
  }
  consola.success("Argo Workflows installed");
  return true;
}
