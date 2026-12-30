# Rotating the secrets an Admin could read (CLEAN-275)

Until the release that carries CLEAN-275, the API sent stored secrets in
plaintext to every Admin, and most of them to the Ranch assistant's tools as
well. From that release on a stored secret is write-only for everybody, the
Owner included: the consoles say "Set" or "Not set", the API answers
`apiKeySet` / `authValueSet` / `botTokenSet` / `set` / `withheld`, and a new
value replaces the old one. Nothing an Admin read before the release stops
working because of that. Treat every value below as known to every person who
held Admin (or Owner) on the installation, and to anyone who could talk to the
assistant as one, and rotate it.

Do it after the release is deployed: before it, the new value is readable the
same way as the old one.

Never paste a value into a ticket, a doc, a chat or a PR. Type it into the
form, the provider's console or the cluster secret, and nowhere else.

## What was readable, and where

| Secret | Where it was readable | Rotate at |
|---|---|---|
| `integrations.bridle_api_key` | `GET /settings`, the Bridle page, every agent's Environment panel (`BRIDLE_API_KEY`) | the setting and the API's `BRIDLE_API_KEY` together: see "The hub key" below |
| `integrations.aws_access_key_id`, `integrations.aws_secret_access_key` | `GET /settings`, the Storage page, every agent's Environment panel | AWS IAM |
| `integrations.github_pat` | `GET /settings`, the GitHub page (the status check ran in the browser with it) | GitHub |
| `knowledge.api_key`, `infrastructure.lightrag_api_key` | `GET /settings`, the Knowledge page; uncatalogued tools read the second | LightRAG |
| `integrations.anthropic_api_key`, `integrations.claude_code_oauth_token` (production, if present) | `GET /settings` and `list_settings`, in full: nothing in the code catalogued or reads them | the provider; then delete the rows |
| Any other setting nobody catalogued | `GET /settings` and `list_settings` / `get_setting`, in full | wherever it came from; delete it if nothing reads it |
| The key of every model credential | `GET /llms`, `/llms/:id` (the edit form was filled with it, the list showed its first and last four characters), every agent's Environment panel (`LLM_API_KEY`) | the provider (Anthropic, OpenAI, Google) |
| The credential of every tool server (`authValue`) | `GET /mcp-servers`, `/mcp-servers/:id` (the form was filled with it), `GET /agents/:id/mcps`, the Environment panel inside `MCP_SERVERS_B64` | the service behind the server |
| Every agent secret, including the OAuth tokens of tool servers (`mcpOauth:<serverId>`) | `GET /agents/:agentId/secrets` and the Secrets tab, for every agent the reader managed | the service each one belongs to |
| Every agent's Telegram bot token | `GET /agents/:id/channels`, the Environment panel (`TELEGRAM_BOT_TOKEN`) | BotFather |
| The Slack notification webhook or bot token | only its last four characters | nothing to rotate for that alone |

CLEAN-271 (v0.3.121) already withheld the key of the credential the Ranch
assistant runs on and the credential of the servers it is handed from
everybody but the Owner; they were readable before that release, and the
Owner read them after it. Rotate them as well.

## How each is rotated in this product

**A setting** (`integrations.*`, `knowledge.*`): open Settings, type the new
value into the field that says "Set · replace" and save. An empty field keeps
what is stored; "Remove" deletes the setting. From the chat: `upsert_setting`.
The `integrations` and `knowledge` groups are among the settings the Ranch
assistant is deployed from: a change made by anybody but the Owner is kept
back from the assistant until the Owner applies it on the Rancher page
("Apply current settings"). Rotate these as the Owner, or apply afterwards.
A setting marked "restart required" reaches a running agent on its restart.

**A model credential**: create a new key in the provider's console, open LLM →
the credential → type the new key into "API key" (it says "Set · replace") and
save. Restart the agents that run on it, then revoke the old key at the
provider. The credential the Ranch assistant runs on is changed by the Owner
only.

**A tool server**: issue a new credential at the service, open MCP servers →
the server → type it and save, restart the agents of the templates it is
attached to, revoke the old one. A server the assistant is handed, and the
built-ins, are changed by the Owner only. An OAuth server: revoke the
connection at the provider and connect the agent again (`start_mcp_oauth`).

**An agent secret**: rotate it at its service, then the agent's Secrets tab →
Replace (or `set_agent_secret`). The runtime reads secrets when it needs
them.

**A Telegram bot**: in BotFather, `/revoke` the bot's token and take the new
one; the agent's Connections → Telegram → Edit → bot token → Save; restart the
agent.

**AWS keys**: in IAM, create a second access key for the same user, set both
`aws_access_key_id` and `aws_secret_access_key` on Settings → Storage, restart
the API (its S3 client is built once per process) and every agent, then
deactivate and delete the old key. On EKS with a pod identity, leave both
blank instead.

**The GitHub token**: generate a new token (scope `read:packages`), set it on
Settings → GitHub and press "Check token", revoke the old one. The cluster's
`ghcr` image pull secret is a separate copy (`TF_VAR_*`, `terraform/README.md`,
"Rotate a secret"): rotate it too if it is the same token.

**The web search key**: create a new key at Brave, set it on Settings →
Secrets → Web search, restart every agent from Ranch (a container that only
restarts keeps the key it was started with), then delete the old key.

**LightRAG**: change the key in the `lightrag-api` secret of the cluster and
restart LightRAG, then set `knowledge.api_key` (and
`infrastructure.lightrag_api_key` if it is set).

## The hub key

Two copies of one value:

- the API checks a runtime's key against its own env, `BRIDLE_API_KEY`, on
  the socket handshake (`bridle/handlers/bridleAgentWs.handler.ts`) and on the
  runtime's internal HTTP routes, in one place
  (`bridle/guards/agentService.check.ts`), and on the cleanup route of the
  browser pool's cron job (`BridleApiKeyGuard`);
- a pod is given the setting `integrations.bridle_api_key` as its
  `BRIDLE_API_KEY` at deploy (`workflow/data/argo-workflow.gateway.ts`).

They must be equal, and the API accepts one key at a time: there is no
overlap. A running runtime is checked only when it connects. So:

1. As the Owner, set `integrations.bridle_api_key` to the new value (Settings
   → Bridle). Running agents keep the old key in their env and stay
   connected. (Set by an Admin, the Ranch assistant would keep the old value
   until the Owner applies it, and would not connect after step 2.)
2. Set the API's `BRIDLE_API_KEY` to the same value: in a Terraform-managed
   cluster `TF_VAR_bridle_api_key` and `terraform apply` (the `ranch-secrets`
   secret in `platform`), locally `api/.env`. The API restarts; every runtime
   reconnects with the old key and is refused.
3. Restart every agent: the Agents page, `restart_template_agents` per
   template, and the Ranch assistant by the Owner. Each comes back with the
   new key.

Agents cannot chat between step 2 and their restart: do it in a quiet hour,
and restart them right after the API is up.

## The signing secret

`JWT_SECRET` signs every token the API issues: a console's access token, the
service token each agent is deployed with, extension tokens, embed tokens,
open links to a file and browser view links. Two things read it: the API, and
the browser pool, which checks view links with the same value.

A released build does not start when `JWT_SECRET` is missing, empty, or a
value printed in the Ranch repository (RANCH-79); it exits with one line that
names the setting. An installation that ran on such a value sets a private
one, as below, before it upgrades.

**A new signing secret ends every token the old one signed, the agents'
included.** The API holds one secret at a time, so there is no overlap: from
its restart on, a token signed before is refused. An agent keeps the token it
was deployed with (it lasts a year), so every agent is restarted after the
API, and comes back with a token signed with the new secret. In order:

1. Generate a value (`openssl rand -hex 32`) and put it where the
   installation keeps the secret: in a Terraform-managed cluster
   `TF_VAR_jwt_secret` and `terraform apply`; otherwise the `JWT_SECRET` key
   of the cluster secret the recipe uses (`ranch-secrets` for `k8s/deploy`,
   `ranch-api-env` for `k8s/platform`); locally `api/.env`. `make k8s-secrets`
   keeps the secret the cluster holds, so it does not rotate one.
2. Restart the API and the browser pool, so that both hold the new value.
3. Restart every agent: the Agents page, `restart_template_agents` per
   template, and the Ranch assistant by the Owner. Until its restart an
   agent's calls to the API are refused.
4. Issue again what people hold outside a console: extension tokens, embed
   tokens, open links.

A signed-in console needs nothing: its session is a cookie the secret does
not sign, and it renews its access token from it on the next request.

Do it in a quiet hour, and restart the agents right after the API is up.

## The key that seals stored secrets

`RANCH_SECRETS_KEY` is optional (RANCH-79). Where it is set, the secrets
this page tells you to rotate are sealed in the database, and rotating one
of them is unchanged: enter the new value where it is set, and it is stored
sealed. The key itself is another matter. The API does not start on a
sealed database without it, so it is never changed by editing the secret
and restarting: stop the API, open the stored secrets with the old key
(`bun dist/scripts/unsealSecrets.js --write`), put the new key in place,
start. The steps, and the way back to an unsealed database, are in
`sealed-secrets.md`.

## The browser pool token

`BROWSER_POOL_TOKEN` is the one credential in front of the browser pool's
control port: whoever holds it can drive every browser of the pool, with the
signed-in profiles on it. The API puts it into the control address an agent's
runtime connects with.

Until RANCH-79 that address also went to people: the console's open and reset
of a browser session returned it, and so did the `browser_session_open` and
`browser_session_reset` tools, whose results stay in a conversation's
transcript. From that release on the address goes to the agent runtime alone.
**An installation that ran an earlier version treats the token as disclosed
and replaces it once, after upgrading.** Transcripts written before are not
rewritten; a new token is what makes the addresses in them useless.

1. Generate a value (`openssl rand -hex 32`) and put it where the
   installation keeps the secret: in a Terraform-managed cluster
   `TF_VAR_browser_pool_token` and `terraform apply`; otherwise the
   `BROWSER_POOL_TOKEN` key of the cluster secret the recipe uses; locally
   the API's env file and the pool's `TOKEN` in `api/docker-compose.yml`,
   which must be the same value.
2. Restart the browser pool and the API together, so that both hold the new
   value. Between the two restarts the API hands out addresses the pool
   refuses.

Agents need no restart: a runtime asks the API for a fresh address each time
it opens a browser. A browser that is open during the restart is closed with
the pool; its profile, and so its sign-in, stays on disk.
