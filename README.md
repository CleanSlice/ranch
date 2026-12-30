![Ranch: set up an AI agent for your product and keep its work under control, on your own Kubernetes](docs/readme/banner.jpg)

# Ranch

[![GitHub stars](https://img.shields.io/github/stars/CleanSlice/ranch?style=flat)](https://github.com/CleanSlice/ranch/stargazers) [![License: Apache-2.0](https://img.shields.io/github/license/CleanSlice/ranch)](LICENSE) [![Latest release](https://img.shields.io/github/v/release/CleanSlice/ranch)](https://github.com/CleanSlice/ranch/releases/latest)

Ranch runs AI agents as pods on Kubernetes. You describe an agent once as a template, start as many as you need, and talk to them from one console. Each agent keeps its own tools, files, secrets and knowledge.

**Who it is for**

- **Product teams** that want an AI agent in their product, on their own servers, with their own keys and data.
- **Operators** who need to see what every agent does, what it costs, and who may talk to it.
- **Developers** who would rather run agents on Kubernetes they already know than on a hosted platform.

[Live demo](https://ranch.cleanslice.org) · [Video](#the-60-second-tour) · [Quick start](#quick-start) · [Examples](#examples) · [Guides](docs/guides)

⭐ **Star the repo to follow releases.**

### The 60-second tour

https://github.com/user-attachments/assets/f25dd40b-1314-4658-901f-5483c273e642

Templates and deploying an agent, skills and tools, the admin panel, who may do what, and how it runs on Kubernetes. Turn the sound on. [Download in 1080p](https://github.com/CleanSlice/ranch/releases/download/media/ranch-demo-1080p.mp4) · [subtitles](https://github.com/CleanSlice/ranch/releases/download/media/ranch-demo.srt)

**Three ways to run it on your machine:**

1. **Ask your coding agent.** Paste this sentence into Claude Code, Codex, Cursor or any agent that runs commands: *"Clone https://github.com/CleanSlice/ranch and follow its AGENTS.md to run Ranch locally."* [`AGENTS.md`](AGENTS.md) tells it what to check, what to run and what to leave to you.
2. **Follow the setup page.** [ranch.cleanslice.org/install](https://ranch.cleanslice.org/install): two commands and three screenshots, from an empty terminal to an agent answering.
3. **Work with the files.** Clone the repository and use the [Quick start](#quick-start) below, or `make setup` and `make dev` from [the development guide](docs/guides/development.md).

![The console: every agent on one orbit, with the open agent and its chat on the right](docs/readme/console.png)

## What you get

- **Agents as pods.** Start, stop and restart them, set CPU and memory per agent, watch their status live.
- **A console for people.** Chat with any agent, follow its steps and sources, share a chat by link.
- **An admin panel for operators.** Model keys, templates, evaluations, users, and everything an agent is connected to.
- **What an agent works with.** A language model from Anthropic or OpenAI, with your own key; knowledge bases; skills; tool servers over MCP.
- **What the owner gets.** Each agent's logs, its usage and cost, and request limits per minute, hour and day ([what they cover](docs/operations/agent-limits.md)).
- **Agents that ask each other.** Connect a peer over A2A and an agent can hand it a question it cannot answer itself.
- **Ways to reach an agent.** The console chat, a website widget, a share link, a Telegram bot, other agents over A2A, and other systems over the HTTP API.

## Quick start

**Look around first.** With only [Bun](https://bun.sh) and [Docker](https://docs.docker.com/get-docker/) installed:

```bash
bun add -g @cleanslice/ranch   # or: npm install -g @cleanslice/ranch
ranch dev --no-k3d
```

The first run offers to clone this repository. Then it starts the API, both web apps and PostgreSQL, and leaves out the cluster and the knowledge stack, so it comes up quickly. You can open the admin panel and the console and set things up, but agents start only once the cluster runs.

**Run agents.** Add [k3d](https://k3d.io), the local Kubernetes cluster the agents run in, and start without the flag:

```bash
ranch dev
```

Now agents run as real pods on your machine. This first start is slow, because it pulls every image, the knowledge stack included: Ollama, LightRAG and its own PostgreSQL. The two Ollama models that stack uses are fetched on first use rather than at startup; `make lightrag-up` pulls them up front instead, about 3 GB. To start a single app, name it: `ranch dev admin`.

**One repository is enough.** What answers in an agent's pod is a separate open-source project, the [runtime](https://github.com/CleanSlice/runtime). You do not clone it: `ranch dev` downloads its published image (about 500 MB) into the local cluster and updates it on every start. Clone it only to change it: [Work on the agent runtime](docs/guides/development.md#work-on-the-agent-runtime).

| Open | To |
|---|---|
| http://localhost:3001 | set things up in the admin panel |
| http://localhost:3000 | talk to agents in the console |
| http://localhost:3333/api | browse the API (Swagger) |

Your first agent takes three steps in the admin panel:

1. Create the owner account. The panel asks for it on first open.
2. Finish setup. After you sign in the panel opens on **Finish setup**, three steps on one page: connect a model with its key, keep the bundled local storage (one button, nothing to type), and create the Rancher, the agent that sets up other agents for you. The menu shows how many steps are left until it is done.
3. Ask the Rancher for an agent in its chat, or make one yourself: add a template under **Templates** (write one, or install it from a zip or a git repository) and press **New agent**. The model is already chosen. The agent starts as a pod, and its chat opens when it is running.

`ranch down` stops everything. All commands: [`cli/README.md`](cli/README.md).

## Examples

The examples use two variables:

```bash
export RANCH_API=http://localhost:3333
export AGENT_ID=<the agent's id, from its page address in the admin panel>
```

### Ask an agent over HTTP

Create an API key with the `embed:mint` scope under **API Keys**, then mint a short-lived token for the person who is asking:

```bash
curl -X POST "$RANCH_API/auth/embed/token" \
  -H "Authorization: Bearer $RANCH_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"sub":"user-123","email":"alice@example.com","expiresIn":"1h"}'
```

```json
{ "token": "eyJhbGciOiJIUzI1NiIs…", "expiresAt": "2026-11-16T18:45:00.000Z" }
```

Put the `token` in `$TOKEN`, send a message and wait for the reply:

```bash
curl -X POST "$RANCH_API/api/agent/$AGENT_ID/message/sync" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"text":"What is your refund policy?"}'
```

```json
{ "text": "<the agent's answer>", "messageId": "a1b2c3…", "ts": 1763318700123 }
```

`ts` is the hub clock in milliseconds. Each `sub` gets its own conversation and history. Without `expiresIn` a token lives 15 minutes, and no token lives longer than 7 days: a longer `expiresIn` is given 7 days, and `expiresAt` says what the token got.

The route waits up to 120 seconds for the agent. A timeout is still `200`, with the sentence `Timeout: no response from agent` in `text` — check the text, not the status. Owner and Admin roles are stripped from a minted token unless the key also carries `embed:mint-admin`; such a token that asks for more than 7 days is refused with `400`.

### Put the chat on your site

```html
<script
  src="https://bridle.cleanslice.org/sdk/latest.js"
  data-api-url="https://api.your-ranch.example"
  data-agent-id="AGENT_ID"
  data-token="JWT_FROM_YOUR_BACKEND"
></script>
```

This adds a chat bubble to the page. For a public agent, list your site under **Allowed origins** (`https://*.example.com` covers every subdomain) and drop `data-token`. The admin panel shows the snippet for every agent, including an inline variant that mounts into your own container.

### Share one chat by link

Press **Share** on an agent in the console. You get one public link that opens a chat with that agent and nothing else: no login, no other pages. Regenerate the link to cut off the old one, or revoke it.

### Talk to an agent in Telegram

1. Make a bot with [@BotFather](https://t.me/BotFather) and copy its token.
2. In the admin panel open the agent, go to **Settings → Connections**, press the plus beside **Telegram** and paste the token.
3. Restart the agent. The Telegram row says **Connected** once the bot is.
4. Write to the bot. It answers a new person, you included, with a code. Send that code to the agent in its chat in the admin panel, and the person is let in.

The agent talks to Telegram directly, not through the API. From runtime 0.48.0 it asks Ranch before it answers a chat that is not a bot administrator's, so those messages count against the agent's request limits, and under "everyone who writes" also against a daily allowance per person ([docs/operations/agent-limits.md](docs/operations/agent-limits.md)). An older runtime's Telegram messages are not covered by the limits.

### Let one agent ask another

Open an agent in the admin panel, go to **A2A** and connect a peer: another agent of this ranch, or an external A2A agent by its address. After a restart the agent has a delegation tool, and it tries a suitable peer before answering "I don't know". The chat shows which peer was asked and why.

### Hear about a failed agent in Slack

Ranch watches the agents it starts. Your cluster tooling can report a failure too, with an API key that has only the `events:write` scope:

```bash
curl -X POST "$RANCH_API/agent-events" \
  -H "Authorization: Bearer $RANCH_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"agentId":"'"$AGENT_ID"'","status":"failed","reason":"CrashLoopBackOff"}'
```

Choose where the team is told under **Settings → Notifications**. Details: [`docs/operations/agent-events.md`](docs/operations/agent-events.md). What *Limited tools* means on that page: [`docs/operations/agent-tools-state.md`](docs/operations/agent-tools-state.md).

## How it works

```mermaid
flowchart LR
  people([You and your team]) --> web[Console and admin panel]
  outside([Your site, HTTP]) --> api
  web --> api[Ranch API]
  api -->|submits a workflow| argo[Argo Workflows]
  argo -->|starts| pods[Agent pods]
  api <-->|chat, tools, files| pods
  pods <-->|A2A| peers[Other agents]
  pods <--> telegram([Telegram])
  api --- db[(PostgreSQL)]
```

People and other systems talk only to the API; a Telegram bot is the exception, its agent answers it directly. The API keeps agents, templates and chats in PostgreSQL, asks Argo Workflows to start a pod for each agent, and relays chat between the pod and whoever is asking. Agent files, skills and secrets live in S3-compatible storage.

## Repository

| Folder | Contents |
|---|---|
| `api/` | The API: agents, the chat hub, the MCP server, usage metering (NestJS, Prisma) |
| `app/` | The console for people who talk to agents (Nuxt) |
| `admin/` | The admin panel for operators (Nuxt) |
| `cli/` | The `ranch` command, published as `@cleanslice/ranch` |
| `k8s/` | Kubernetes manifests: Argo CD apps, workflow templates, platform deployments |
| `terraform/` | Hetzner Cloud infrastructure |
| `extension/` | A Chrome extension that hands an agent your logged-in browser session |
| `ee/` | Reserved for paid features, under their own licence; empty today |
| `specs/` | The specification behind each feature |

Code is organised in slices, following [CleanSlice](https://github.com/CleanSlice): each feature keeps its API, data and UI together.

## Deploy to your own cloud

Ranch ships with Terraform for Hetzner Cloud and deploys through Argo CD.

```bash
cp -r terraform/environments/dev terraform/environments/myenv   # then fill in terraform.tfvars
make infra-init ENV=myenv
make infra-apply ENV=myenv
```

The remaining steps (snapshots, platform services, DNS, secrets) are in [`docs/guides/deploy.md`](docs/guides/deploy.md) and [`terraform/README.md`](terraform/README.md).

## Guides

| Guide | Covers |
|---|---|
| [Development](docs/guides/development.md) | Prerequisites, `make` targets, local endpoints, the Prisma schema per slice, translations |
| [Architecture](docs/guides/architecture.md) | Components, tech stack, project structure |
| [A2A and peers](docs/guides/a2a.md) | Agent cards, connecting peers, delegation limits |
| [Tools and skills](docs/guides/tools-and-skills.md) | The Tools panel, the skills library |
| [Share links](docs/guides/share-links.md) | How public chat links work |
| [Sessions and authentication](docs/guides/auth.md) | Console sessions, token kinds, the public route list |
| [Sources in answers](docs/guides/chat-sources.md) | Citations, reader access to documents |
| [Events and notifications](docs/guides/events.md) | Failure reports and Slack |
| [Deploy](docs/guides/deploy.md) | Hetzner step by step, forking, cluster management, GitOps flow |

## Contributing

Bug reports, docs fixes and code are welcome. [`CONTRIBUTING.md`](CONTRIBUTING.md) covers how to start, report a bug and send a change. Small, self-contained tasks carry the [`good first issue`](https://github.com/CleanSlice/ranch/labels/good%20first%20issue) label.

## License

Ranch is open core. The core is licensed under the [Apache License 2.0](LICENSE): you may run it on your own infrastructure, change it and redistribute it, for any purpose, under the terms of that licence. Copyright 2026 CleanSlice; see [`NOTICE`](NOTICE).

Two folders carry their own licence:

| Folder | Licence |
|---|---|
| `cli/` | MIT. The `ranch` command, published to npm as `@cleanslice/ranch`; see [`cli/LICENSE`](cli/LICENSE) |
| `ee/` | Commercial. Reserved for paid features of Ranch and empty today; see [`ee/README.md`](ee/README.md) |

The name Ranch and its logos are not licensed with the code: the Apache licence grants no trademark rights.
