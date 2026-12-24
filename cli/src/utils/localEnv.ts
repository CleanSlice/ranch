import { readFileSync } from "node:fs";
import { lookup } from "node:dns/promises";
import { join } from "node:path";
import { consola } from "consola";
import { parseDotEnv } from "./ghcr";

/** The name agent pods use for the host, aliased by k8s/local/coredns-host-alias.yaml. */
export const HOST_ALIAS = "host.k3d.internal";

/**
 * The api's MCP endpoint as an agent pod sees it when the api runs on the
 * host. Without it the api seeds the in-cluster address, which resolves
 * nowhere locally, and every chat says "Limited tools" (RANCH-58).
 */
export const LOCAL_RANCH_MCP_URL = `http://${HOST_ALIAS}:3333/mcp/mcp`;

/**
 * What `ranch dev` adds to the dev servers' environment when the k3d cluster
 * is up. A value the person set themselves, in `api/.env` or in their shell,
 * is never replaced: only what is missing is filled in.
 *
 * KUBECONFIG is the exception that is always set when nobody chose one: the
 * api reads the default `~/.kube/config` otherwise, and on a machine where
 * that file is missing it falls back to http://localhost:8080 and reports
 * "HTTP protocol is not allowed when skipTLSVerify is not set", which names
 * none of the real causes.
 *
 * AGENT_IMAGE_PULL_POLICY is passed only when the runtime image is in the
 * cluster. The API's own default asks the registry at every agent start, so
 * an install started without this CLI step never sticks to an old image.
 */
export function k3dDevEnv(
  apiEnv: Record<string, string>,
  shellEnv: Record<string, string | undefined>,
  kubeconfig: string,
  runtimeImageReady: boolean,
): Record<string, string> {
  const isSet = (key: string) => key in apiEnv || Boolean(shellEnv[key]);
  const out: Record<string, string> = {};
  if (!isSet("KUBECONFIG")) out.KUBECONFIG = kubeconfig;
  if (!isSet("RANCH_MCP_URL")) out.RANCH_MCP_URL = LOCAL_RANCH_MCP_URL;
  if (runtimeImageReady && !isSet("AGENT_IMAGE_PULL_POLICY")) {
    out.AGENT_IMAGE_PULL_POLICY = "IfNotPresent";
  }
  return out;
}

export function readApiEnv(root: string): Record<string, string> {
  try {
    return parseDotEnv(readFileSync(join(root, "api", ".env"), "utf8"));
  } catch {
    return {};
  }
}

export function hostsFileHint(platform = process.platform): string {
  const line = `127.0.0.1 ${HOST_ALIAS}`;
  if (platform === "win32") {
    return `Add this line to C:\\Windows\\System32\\drivers\\etc\\hosts (as administrator):\n  ${line}`;
  }
  return `Add this line to /etc/hosts:\n  echo "${line}" | sudo tee -a /etc/hosts`;
}

/**
 * The api builds agent-card addresses from the same host name the pods dial
 * (integrations.ranch_api_url), and fetches some of them itself. On the host
 * that name exists only if the hosts file says so; without it agents cannot
 * reach each other (PEER_CARD_UNREACHABLE). Editing the hosts file needs
 * elevated rights, so the CLI says what to add instead of doing it.
 */
export async function warnIfHostAliasMissing(): Promise<void> {
  try {
    await lookup(HOST_ALIAS);
  } catch {
    consola.warn(
      `${HOST_ALIAS} does not resolve on this machine, so agents cannot reach each other over A2A (PEER_CARD_UNREACHABLE).\n${hostsFileHint()}\nThen restart \`ranch dev\`.`,
    );
  }
}
