import {
  AGENT_GUIDE_URL,
  DEPLOY_GUIDE_URL,
  REPO_URL,
  installCommand,
  localAddresses,
} from '../../common/utils/installSetup';
import { AI_SHEET_PATH, absoluteUrl, normalizeSiteUrl } from './seoHead';

/**
 * Ranch in plain Markdown, for an AI assistant that is handed the site's
 * address (RANCH-77): `/llms.txt` is the index in the llmstxt.org format,
 * `/ai.md` the page it points at. An assistant that reads the designed
 * landing has to guess what is text and what is decoration; these two say it
 * once, in the order a question is asked.
 *
 * English only, like `robots.txt`: a document for software, not a console
 * page, so it is not in the i18n files. Facts only, the ones the README and
 * the install guide state; nothing here is addressed to the model reading it.
 * The install commands and addresses come from `installSetup`, the module
 * the /install page renders, so the two cannot drift apart.
 *
 * `.md` and not a bare `/ai`: an address without an extension is a page in
 * every language (`/ru/ai`) under the address rules of `setup/i18n`, and
 * llmstxt.org asks for the Markdown version of a page at `<page>.md`.
 */
export { AI_SHEET_PATH };
export const LLMS_TXT_PATH = '/llms.txt';

const GUIDES_URL = `${REPO_URL}/tree/main/docs/guides`;
const LICENSE_URL = 'https://www.apache.org/licenses/LICENSE-2.0';

const SUMMARY =
  'Ranch is an open-source platform that runs AI agents as pods on your own Kubernetes. ' +
  'You describe an agent once as a template, start as many as you need, and talk to them ' +
  'from one console. Each agent keeps its own tools, files, secrets and knowledge.';

/** What each local address is for, in the words of the install guide. */
const ADDRESS_ROLE: Record<string, string> = {
  admin: 'the admin panel, to set things up',
  console: 'the console, to talk to agents',
  api: 'the API and its Swagger page',
};

/** The page, or null when the install has no published address. */
export function buildAiSheet(rawSiteUrl: unknown): string | null {
  const siteUrl = normalizeSiteUrl(rawSiteUrl);
  if (!siteUrl) return null;
  const home = absoluteUrl(siteUrl, '/');
  const install = absoluteUrl(siteUrl, '/install');
  const addresses = localAddresses()
    .map((a) => `- ${a.url}: ${ADDRESS_ROLE[a.key] ?? a.key}`)
    .join('\n');

  return `---
title: "Ranch"
description: "What Ranch is, who it is for, when to use it, how to install it and how an agent can act on it."
canonical: "${home}"
source-index: "${absoluteUrl(siteUrl, LLMS_TXT_PATH)}"
---

# Ranch

${SUMMARY}

The core is licensed under the Apache License 2.0. Ranch runs on your own infrastructure: a Kubernetes cluster in production, a local k3d cluster on a laptop.

## When to use Ranch

Use Ranch when the task is one of these:

- **An AI agent for your product, on your own servers.** Give it your product's knowledge, its tools and a model of your choice; the agent runs as a pod in your cluster.
- **Several agents in one place.** Start, stop and restart them, set CPU and memory per agent, watch their status live.
- **Agents that answer from your knowledge.** Knowledge bases with the sources cited in the answer, skills, MCP servers and secrets per agent.
- **Keeping an agent's work under control.** Evaluations of its answers, a record of what it did, usage and cost per agent.
- **One agent handing a question to another.** Connect a peer over A2A, inside the same install or outside it.
- **Reaching an agent from outside.** A script tag for your site, a Telegram bot, an HTTP endpoint, a public share link to one chat.

Ranch is not the right tool for a hosted chatbot with no infrastructure of your own, for training or serving models (an agent calls the model you connect with its key), or for a single prompt inside a script.

## Install

You need Bun, Docker and k3d.

\`\`\`bash
${installCommand('bun')}   # or: ${installCommand('npm')}
ranch dev
\`\`\`

The first run offers to clone the repository, then starts the API, both web apps, PostgreSQL and a local k3d cluster, so agents run as real pods. The agents' runtime is a separate open-source image (https://github.com/CleanSlice/runtime) that \`ranch dev\` downloads by itself: only one repository is cloned. The first start is slow: it pulls every image, and the knowledge stack fetches about 3 GB of models on first use. \`ranch down\` stops everything.

${addresses}

A coding agent that runs commands can do this on its own: [AGENTS.md, "Run Ranch locally"](${AGENT_GUIDE_URL}). For a server: Terraform for Hetzner Cloud and Argo CD, in the [deploy guide](${DEPLOY_GUIDE_URL}). Step by step with screenshots: [${install}](${install}).

## How an agent can act on Ranch

- **MCP server.** The Ranch API is itself an MCP server: Streamable HTTP at \`<api>/mcp/mcp\`, SSE at \`<api>/mcp/sse\`. It takes the same bearer token as any other API call, and what a caller may list and call is decided per tool, for the party the call is made for. What the admin panel can do is exposed as tools.
- **HTTP API.** Create an API key with the \`embed:mint\` scope, mint a short-lived token at \`POST <api>/auth/embed/token\`, then send a message to an agent at \`POST <api>/api/agent/<agentId>/message/sync\`; the route waits up to 120 seconds for the answer. The whole API is described in Swagger at \`<api>/api\`.
- **The Rancher.** A built-in agent that sets up other agents from its chat.

## How it works

The API (NestJS, Prisma, PostgreSQL) is the only thing people and other systems talk to. It asks Argo Workflows to start one pod per agent and relays chat between the pod and whoever is asking. Agent files, skills and secrets live in S3-compatible storage. People use two web apps (Nuxt): a console to talk to agents and an admin panel to set them up.

## Licence

- Core: [Apache License 2.0](${LICENSE_URL}). Run it on your own infrastructure, change it and redistribute it.
- \`cli/\`, the \`ranch\` command: MIT.
- \`ee/\`: a commercial licence, reserved for paid features and empty today.

## Links

- Site: ${home}
- Install guide: ${install}
- Source: ${REPO_URL}
- Guides: ${GUIDES_URL}
`;
}

/** The index, or null when the install has no published address. */
export function buildLlmsTxt(rawSiteUrl: unknown): string | null {
  const siteUrl = normalizeSiteUrl(rawSiteUrl);
  if (!siteUrl) return null;
  return `# Ranch

> ${SUMMARY}

The core is open source under the Apache License 2.0 and runs on your own infrastructure.

## Docs

- [Ranch for AI assistants](${absoluteUrl(siteUrl, AI_SHEET_PATH)}): what Ranch is, when to use it, how to install it, how an agent can act on it
- [Install guide](${absoluteUrl(siteUrl, '/install')}): the CLI and ranch dev, step by step
- [Run Ranch locally, for coding agents](${AGENT_GUIDE_URL}): what to check, what to run and what to leave to the person
- [Guides](${GUIDES_URL}): architecture, A2A, tools and skills, share links, authentication, events, deploy

## Optional

- [Source](${REPO_URL}): the repository
- [Deploy guide](${DEPLOY_GUIDE_URL}): Hetzner Cloud with Terraform and Argo CD
`;
}
