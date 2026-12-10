import { describe, expect, test } from "bun:test";
import { LOCAL_RANCH_MCP_URL, hostsFileHint, k3dDevEnv } from "./localEnv";

const KUBECONFIG = "/home/someone/.kube/ranch-local.yaml";

describe("k3dDevEnv", () => {
  test("fills in the cluster's kubeconfig and the host MCP address when nothing sets them", () => {
    expect(k3dDevEnv({}, {}, KUBECONFIG)).toEqual({
      KUBECONFIG,
      RANCH_MCP_URL: LOCAL_RANCH_MCP_URL,
    });
  });

  test("the MCP address is the api on the host as a pod sees it", () => {
    expect(LOCAL_RANCH_MCP_URL).toBe("http://host.k3d.internal:3333/mcp/mcp");
  });

  test("never replaces a value api/.env sets, even an empty one", () => {
    const env = k3dDevEnv(
      { RANCH_MCP_URL: "http://example.com/mcp/mcp", KUBECONFIG: "" },
      {},
      KUBECONFIG,
    );
    expect(env).toEqual({});
  });

  test("never replaces a value the shell already exports", () => {
    const env = k3dDevEnv({}, { KUBECONFIG: "/elsewhere.yaml" }, KUBECONFIG);
    expect(env).toEqual({ RANCH_MCP_URL: LOCAL_RANCH_MCP_URL });
  });

  test("an empty shell variable counts as unset", () => {
    const env = k3dDevEnv({}, { KUBECONFIG: "" }, KUBECONFIG);
    expect(env.KUBECONFIG).toBe(KUBECONFIG);
  });
});

describe("hostsFileHint", () => {
  test("windows names the hosts file and that it needs an administrator", () => {
    const hint = hostsFileHint("win32");
    expect(hint).toContain("C:\\Windows\\System32\\drivers\\etc\\hosts");
    expect(hint).toContain("administrator");
    expect(hint).toContain("127.0.0.1 host.k3d.internal");
  });

  test("elsewhere it is /etc/hosts through sudo", () => {
    const hint = hostsFileHint("darwin");
    expect(hint).toContain("/etc/hosts");
    expect(hint).toContain("sudo");
    expect(hint).toContain("127.0.0.1 host.k3d.internal");
  });
});
