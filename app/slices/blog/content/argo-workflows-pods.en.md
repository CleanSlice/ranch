When several AI agents share one process, they share everything else too. A browser session started by one agent can take the memory the others need, every agent's secrets sit in the same environment, and nobody can say what a single agent costs to run.

In [Ranch](https://github.com/CleanSlice/ranch), an open-source (Apache-2.0) platform for running AI agents on your own Kubernetes, every agent is its own pod. It has its own CPU and memory limits, its own environment, files and secrets, and it can crash, restart or be upgraded without touching the agents next to it. The Ranch API never creates these pods itself: it describes each deploy as an [Argo Workflow](https://argoproj.github.io/workflows/) and hands it to Argo.

```text
  Admin panel ── "New agent" ──►  Ranch API (NestJS)
                                    │  builds a Workflow manifest in code
                                    │  POST /api/v1/workflows/agents
                                    ▼
                               Argo Workflows
                                    │  step 1: delete the old pod, if any
                                    │  step 2: create the new pod, wait for Running
                                    ▼
                          Pod  agent-<id>   (namespace "agents")
                                    │  pulls its files and config from S3
                                    │  opens a WebSocket back to the API hub
                                    ▼
                      Console, site widget, Telegram, HTTP API
                      (all of them talk to the agent through the API)
```

People and other systems only ever talk to the API. It keeps agents, templates and chats in PostgreSQL, asks Argo to start a pod for each agent, and relays messages between the pod and whoever is asking.

## One pod per agent

An agent's pod is always named `agent-<agentId>` and lives in a dedicated `agents` namespace, with three labels:

```yaml
labels:
  app: ranch-agent
  ranch/agent-id: <agentId>
  ranch/template-id: <templateId>
```

The API watches pods by `app=ranch-agent` and uses `ranch/agent-id` to map every Kubernetes event back to an agent.

Argo creates the pod through a `resource` step, so the pod has no owner reference to the Workflow. When the Workflow object is garbage-collected an hour after the deploy, the agent keeps running; the Workflow describes one deploy and has no say over the agent's life afterwards.

## The Workflow manifest, built in code

We started with an Argo `WorkflowTemplate` in a YAML file, full of `{{workflow.parameters.X}}` placeholders for the API to fill. Production then got a second copy of that template inside its Terraform, and the two copies drifted apart.

Now the API builds the whole Workflow in TypeScript and submits it fully baked: every value is substituted before the manifest leaves the API, so there are no parameters and no separate template to keep in sync. The pod spec inside the Workflow is a JSON-stringified object. Argo's `resource.manifest` accepts JSON, which is also valid YAML, and this avoids escaping YAML inside YAML.

Submitting is one call to the Argo Server REST API:

```ts
const workflow = buildAgentWorkflow(await this.resolveManifestInput(data));
const argoUrl = await this.infraConfig.getArgoUrl();

const response = await fetch(`${argoUrl}/api/v1/workflows/agents`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ workflow }),
});
```

The gateway behind this call has two implementations, Argo and a mock, and a single setting picks one, so the rest of Ranch can run without any cluster. `ranch dev` uses the real one and starts a local k3d cluster with Argo Workflows, which means agents are real pods on a laptop as well.

## Two steps: delete, then create

The Workflow has exactly two steps:

```ts
steps: [
  [{ name: 'cleanup-old', template: 'cleanup-pod', continueOn: { failed: true } }],
  [{ name: 'run-agent',   template: 'agent-pod' }],
],
```

`cleanup-old` deletes `agent-<id>` with `--ignore-not-found --wait=true --timeout=30s`. Since an agent's pod name never changes, a restart or an upgrade runs the same Workflow as the first deploy: delete whatever is there, then create. A missing pod is not an error thanks to `--ignore-not-found`, and with `continueOn: failed` the Workflow goes on to the second step even when the delete itself fails.

`run-agent` creates the pod and waits for it:

```ts
resource: {
  action: 'create',
  successCondition: 'status.phase == Running',
  failureCondition: 'status.phase in (Failed, Succeeded)',
  manifest: JSON.stringify(agentPodManifest),
}
```

`Succeeded` is listed as a failure on purpose. A runtime image without a command, such as a plain `node:18-alpine`, exits with code 0 in under a second; its pod jumps from `Pending` straight to `Succeeded`, and before we added that `failureCondition` Argo went on watching the resource forever.

Two settings keep the `agents` namespace clean over many restarts. `podGC: OnPodCompletion` removes Argo's own executor pods as soon as each step finishes, and `ttlStrategy.secondsAfterCompletion: 3600` removes the Workflow object an hour later, which leaves enough time to run `argo get` on a failed deploy.

Argo runs both steps under a service account called `workflow`. Its Role covers pods, pod logs, reading config maps and Argo's own resources, all inside the `agents` namespace.

## CPU requests: from 2 CPU to 100m

The first version of the pod spec used Guaranteed QoS, with requests equal to limits at 2 CPU and 2 GiB per agent. On small Hetzner nodes, not even one agent fitted next to the platform pods.

The second version requested 500m CPU, and then we measured what agents actually use: about 10–20 millicores when idle. Around 14 agents reserved all 8 vCPUs of a node whose real load was 8%, and new agents waited in `Pending` with "Insufficient cpu", because the scheduler places pods by their requests and ignores their real usage.

Every agent pod is now Burstable:

```ts
resources: {
  requests: { cpu: '100m', memory: '512Mi' },   // the idle footprint
  limits:   { cpu: i.cpu, memory: i.memory },   // set by the operator per agent
},
```

The low requests let the scheduler put many agents on one node, while the limits, which the operator sets per agent, still let an agent use its full budget when it works, for example while it drives a headless Chromium. Memory stays at 512 MiB because that is what an idle agent really holds, and memory is now what limits density: about 28 agents fit on a Hetzner cx43 (8 vCPU, 16 GB).

Ranch treats these two numbers as one "agent slot". The capacity endpoint divides the free resources on agent nodes by that slot, and the admin panel shows how many more agents fit before anyone presses Deploy.

## A node pool for agents

The pod spec pins agents to their own nodes:

```ts
nodeSelector: { 'node-role': 'agents' },
tolerations: [{ key: 'workload', value: 'agent', effect: 'NoSchedule' }],
```

Agent nodes carry the label `node-role=agents` and the taint `workload=agent:NoSchedule`. Agents can only land there. Of Ranch's own services, only the knowledge stack (LightRAG and its database) shares these nodes, so the control plane, the API and the consoles never compete with an agent's browser session for memory.

On Hetzner Cloud this is one always-on agent node plus a cluster-autoscaler pool of up to three more. When agent pods go `Pending` with "Insufficient memory" or "Insufficient cpu", the autoscaler adds a node with the same label and taint, and it removes the node again once it sits idle. With default settings that comes to roughly 110 agents before anyone needs to raise a limit.

## Readiness and the hub connection

Kubernetes reports a pod as `Running` once its main process has started. An agent at that point still has to pull its files from S3, connect its channels and start its main loop. The runtime opens its HTTP port only after all of that, and the pod spec probes that port:

```ts
startupProbe:   { httpGet: { path: '/', port: 3000 }, periodSeconds: 2, failureThreshold: 90 },
readinessProbe: { httpGet: { path: '/', port: 3000 }, periodSeconds: 5, failureThreshold: 3 },
```

A ready pod can answer, and a slow first start gets up to three minutes (90 checks, two seconds apart) before Kubernetes gives up.

People reach an agent through the API, so a ready pod also has to connect to it. The pod opens a WebSocket to the API's hub at `/ws/agent` and authenticates with an API key and its agent id. If a pod is Running and Ready but stays off the hub for more than a minute, Ranch shows the agent as **unreachable** instead of running. A fresh deploy gets five minutes before this check applies.

That status came out of an incident. One installation had no hub address in its settings, so the deploy fell back to the default meant for local development, an address that exists only inside a k3d cluster on a laptop. The pod started and passed its probes, the agent list said "running", and nobody could reach the agent for 19 hours. Each deploy now checks the two hub settings and warns which one is empty and where to set it.

## Pod status from a Kubernetes watch

The API does not ask Argo for status. It opens a Kubernetes watch on the `agents` namespace, filtered by `app=ranch-agent`, and keeps the latest state of every agent pod in memory.

Events that happen while a watch reconnects are lost, so each reconnect (with a backoff from 1 to 30 seconds) starts with a full list of pods. The API compares that list with what it held and replays every difference: new pods, deleted pods, phase and readiness changes, restart counts.

A reconciler turns these events into the agent's status in the database. A container waiting with `CrashLoopBackOff`, `ImagePullBackOff`, `ErrImagePull`, `CreateContainerConfigError` or `CreateContainerError` marks the agent as failed. Redeploys needed one more rule: between `cleanup-old` and `run-agent` an agent legitimately has no pod for 10–30 seconds, and before the API allowed for that, a healthy restart showed "failed" in the console for a moment. A missing pod within five minutes of a deploy is no longer treated as a failure.

## The pod environment

Everything an agent pod needs to start comes from environment variables: its id, the LLM provider and key, where its files live in S3 (`agents/<id>`), the hub address, its MCP tool servers and its agent config. The last two are JSON, base64-encoded, because that is how the runtime reads them.

One function builds this list. The real pod spec uses it, and so does the admin panel's Environment view, which shows an operator exactly what the pod will get on its next deploy; with a single builder, the two cannot show different things.

The same function drops every variable with an empty value, which fixed a real bug. To the runtime, `FOO=""` and an unset `FOO` mean different things, because a `??` fallback keeps the empty string. An empty `LLM_AUX_API_KEY=""` made the runtime's background model fail with "No credentials", where an unset variable would have fallen back to the main key.

## restartPolicy: Always

An agent can change its own channels, for example connect a Telegram bot, and then restart itself with a clean exit so that it boots with the new config from S3. The first pod spec had `restartPolicy: Never`, and a clean exit left the pod in `Succeeded` for good: a dead agent whose database row still said "running".

With `Always`, the kubelet restarts the container in place, the agent loads its new config without a new Workflow, and a real boot crash still shows up as `CrashLoopBackOff`, which the reconciler already maps to "failed".

The image pull policy is `Always` as well, so a restart picks up a newer image published under the same tag. A local install that already has the runtime image uses `IfNotPresent` and can start agents without a registry.

## What Argo does in Ranch

Argo handles the deploy and nothing else. Through the Workflow, a deploy gets an order (cleanup before create), conditions that decide whether it worked, a phase the API can read, a terminate call that cancels it, logs through the Argo API and an hour of history for debugging. The same Workflow runs on a laptop in k3d and on the production cluster. Once the pod is up, the agent is a plain Pod with `restartPolicy: Always`, and its in-place restarts never involve Argo.

## Try it

Ranch is open source under Apache-2.0. One command starts the API, both web apps, PostgreSQL and a local k3d cluster, so agents run as real pods on your machine. You need Bun, Docker and k3d, and the first start is slow because it pulls every image:

```bash
npm install -g @cleanslice/ranch
ranch dev
```

The pod spec from this article is in `api/src/slices/workflow/data/agent-workflow.manifest.ts`.

- Repository: https://github.com/CleanSlice/ranch
- Live demo, no sign-up: https://ranch.cleanslice.org

If you run agents on Kubernetes differently, tell us in [GitHub Discussions](https://github.com/CleanSlice/ranch/discussions). And if the article helped, a star on GitHub helps other people find the project.
