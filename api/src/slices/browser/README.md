# browser slice

Shared browser-pool sessions for the runtime's `browser_play` tool. Solves
three concrete problems we hit on Instagram automation:

1. **Persistent logins across pod restarts** — cookies live on a PVC
   namespaced by `(userId, accountKey)`, never on the runtime pod.
2. **2FA / CAPTCHA flows** — when a profile loses its session, the API
   mints a 15-min VNC URL; the user opens it in their browser, logs in
   by hand, and the agent picks up where it left off.
3. **Stuck sessions** — when `browser_play` times out at 120s, the
   admin UI's "Reset" button drops the browser process and starts a
   fresh one on the same profile (no need to re-login).

## Wire diagram

```
┌─────────────────┐  /browser/sessions     ┌──────────────┐
│  admin UI (Nuxt)│ ◄────────────────────► │              │
└─────────────────┘    JWT auth            │              │
                                           │  ranch-api   │
┌─────────────────┐  /browser/internal/*   │  (this slice)│
│  runtime pod    │ ◄────────────────────► │              │
└────────┬────────┘    x-bridle-api-key    └──────┬───────┘
         │                                        │
         │ CDP WebSocket                          │  Postgres
         │ ws://browser-pool:3000?token=...       │  (BrowserSession)
         ▼                                        │
┌──────────────────────────────────────────┐      │
│  browser-pool (StatefulSet)              │      │
│  ─ headless Chromium per CDP connect     │      │
│  ─ profiles on PVC: /profiles/<u>/<a>.<k> │      │
│  ─ noVNC live view on the same port      │      │
└──────────────────────────────────────────┘      │
       ▲                                          │
       │  https://browser.ranch.cleanslice.org    │
       │  (signed link, one session at a time)    │
       │                                          │
┌──────┴────────┐                                 │
│  end user     │ ◄───────────────────────────────┘
│  (does 2FA)   │   Telegram: "open <vncUrl>"
└───────────────┘
```

## One session at a time: the pool is a queue

The pool image draws every browser it starts on **one** display, and a view
link opens that display with its keyboard and mouse. A link is signed for
one session; what it shows is whatever is on the display. Until the pool has
a display per session, the rule is (RANCH-79, A10):

- **One person's session holds the display.** A session takes it when it is
  opened, reset, or given a link (`openSession`, `resetSession`,
  `mintVncUrl`), and holds it until the last link handed out for it expires
  (15 minutes, `VIEW_LINK_TTL_MS`).
- **A second person waits.** While the display is held, another person's
  open, reset and link request answer `409` with code
  `BROWSER_DISPLAY_BUSY` and a sentence that says until when. Nothing is
  started or changed for them. The same sentence comes back on the console
  routes, on the runtime's routes and from the tools, because the rule sits
  in the gateway all of them call (`domain/browserDisplay.ts`).
- **An open of a session that already exists is not refused.** While the
  display is not its person's, it answers with the session, `vncUrl: null`
  and, on the runtime's route, an empty `cdpUrl`; it takes and starts
  nothing. A runtime says "the person is done" by opening the session and
  then reading its cookies, and the cookies need no display. A person with
  no such session gets the `409`. A harvest whose browser is gone while
  the display is somebody else's answers the same `409`.
- **The same person may move on.** Their next session takes the display from
  their earlier one, whose browser the API lets go.
- **A turn has a longest length once somebody waits.** A person nobody is
  waiting behind may keep the display by asking for new links. Once another
  person has asked, the turn ends 45 minutes after it began
  (`LONGEST_HOLD_MS`, three links): a further open, reset or link request
  answers `409` `BROWSER_DISPLAY_TURN_ENDED`, the link already out works
  until it expires, and the display is the next person's. The one whose
  turn ended is let back when the other has had theirs, or a link's time
  after the display came free with nobody taking it.
- **Closing a session does not free the display early.** Its link is still
  out and can be opened until it expires.
- **A view ends with its link.** The proxy closes the picture when the link
  expires; the person asks for a new link, which is given while the session
  still holds the display or the display is free.

The proxy in the pool image keeps the other half: it opens the display only
for the session that took it last, and turns away a link of an earlier one
(`k8s/browser-pool-image/view-rule.mjs`).

What this does not do, stated plainly:

- It is one interactive login at a time per installation. For occasional
  logins that is the common case; for a busy installation it is a queue.
- The hold is kept in the API's memory. It relies on one API process and one
  pool pod, which is how the recipes deploy. After an API restart a link
  handed out before it can still be opened until it expires; the current
  pool image turns it away as soon as a later session's link is used.
- The Owner's sessions are stored under two ids (`admin` from the chat,
  the account id from the console). The display treats both as one holder;
  the session rows themselves stay apart.
- A runtime that holds the pool's control address can keep a browser on the
  display past its link. The control address goes to runtimes only.
- A display per session (the real fix) is a redesign of the pool image, with
  a task of its own.

## Files

```
browser.prisma                       BrowserSession model
browser.module.ts
browser.controller.ts                /browser/sessions (JWT-guarded)
browser.internal.controller.ts       /browser/internal/sessions (the runtime's door)
browser.tool.ts                      MCP @Tool wrappers
domain/
  browser.gateway.ts                 IBrowserGateway (DI token)
  browser.types.ts                   IBrowserSessionData, status enum
  browserDisplay.ts                  who holds the pool's display, and the waiting refusal
data/
  browser.gateway.ts                 Prisma + URL minting
  browser.mapper.ts
  browserless.client.ts              CDP / VNC URL construction
dtos/
  openSession.dto.ts
  sessionResponse.dto.ts
  setStatus.dto.ts
  cleanupSessions.dto.ts
```

## Deploy checklist

```
# 1. Generate the pool token and add it to tfvars (gitignored — never commit).
echo "browser_pool_token = \"$(openssl rand -hex 32)\"" \
  >> terraform/environments/dreamvention/terraform.tfvars

# 2. Apply terraform — recreates ranch-secrets with BROWSER_POOL_TOKEN added.
cd terraform/environments/dreamvention && terraform apply

# 3. Apply the new k8s manifests + the updated ranch-api Deployment.
kubectl apply -f k8s/deploy/30-api.yaml
kubectl apply -f k8s/deploy/50-browser-pool.yaml
kubectl apply -f k8s/deploy/51-browser-pool-cleanup.yaml

# 4. Run prisma migrations — the API initContainer does this automatically
#    on pod start, but in dev you'll want to bump it manually:
cd api && bunx prisma migrate dev --name add-browser-session

# 5. Regenerate the admin SDK from swagger so BrowserService exists:
cd admin && bun run gen:api

# 6. Bump runtime image — playwright.repository.ts now talks the
#    browserless Playwright protocol to the pool.
docker build runtime/ -t ghcr.io/cleanslice/runtime:0.10.0 && docker push ...
```

The pool token lives in `ranch-secrets` (key `BROWSER_POOL_TOKEN`), provisioned
by `terraform/modules/apps/main.tf`. It is **never** in a k8s manifest under
`k8s/deploy/` — those YAMLs only reference the Secret by name. To rotate, edit
`terraform.tfvars` and re-apply terraform; then restart both pods so they pick
up the new value:

```
kubectl -n platform rollout restart \
  statefulset/browser-pool deployment/ranch-api
```

## Skill prompt fragment

Drop this into any skill that uses `browser_play` (instagram-ads, paid-ads,
integrations, etc.) so agents know how to handle the new login flow:

```md
## Browser sessions

`browser_play` runs in a shared browser pool. Each profile is logged in
once and the cookies persist across calls. When a profile loses its login:

1. `browser_play` returns `{ needsLogin: true, vncUrl, sessionId }`.
2. Forward `vncUrl` to the user verbatim: "Open this link, log in, then
   tell me when you're done: <vncUrl>". The URL is valid for 15 minutes.
3. Wait for the user to confirm. Do NOT retry `browser_play` until they
   say they've logged in.
4. After confirmation, retry the original `browser_play` call as-is.

If `browser_play` returns `ok: false` with an error and a `vncUrl`,
something more serious is wrong — share the error with the user and
let them decide whether to log in again or reset the session.
```

## Trust boundaries

- `/browser/sessions/*` is gated by `JwtAuthGuard` — only the user who
  owns a session can act on it. `findById` and `requireOwned` both
  filter by `userId` from the JWT.
- `/browser/internal/sessions/*` is the runtime's door, gated by
  `AgentServiceGuard` (RANCH-79): the hub key, and beside it the agent's
  own token (`Authorization: Bearer`). With the token, the session is
  opened only for the person its acting token proves
  (`x-ranch-acting-token`, the token the hub hands the runtime with that
  person's message): `userId` in the body must be that person, as their
  account id or as the chat sender id (`admin` for the Owner), because
  existing profiles are stored under either. A call that names somebody
  else is refused with `PERSON_NOT_PROVEN`. A turn nobody signed in for (a
  messenger sender, a share visitor) carries no acting token and keeps its
  session under the name it came with; an account's id without an acting
  token is refused.
- A runtime from before that change sends the hub key alone and forwards
  `ctx.from` as `userId`. It still works, and anyone holding the hub key
  can claim any userId on that path. Each such agent is named once in the
  start report (`hub_key_alone`); a later release refuses the key alone.
- `/browser/internal/sessions/cleanup` is called by the pool's cron job.
  It names no agent and no person, and stays behind the hub key alone
  (`BridleApiKeyGuard`).
- Profile paths are built only inside `BrowserlessClient.profilePath()`
  — the only place that joins `userId` and `accountKey` into a
  filesystem path. `accountKey` is validated against
  `^[a-zA-Z0-9_:\-]+$` in the DTO before it reaches the gateway.
- The CDP URL embeds the pool token and launch args — never expose to
  the agent or the UI. Only the runtime's door
  (`browser/internal/sessions`) returns it; the console routes and the
  tools answer an open and a reset with `viewOfConnection`: the session
  and the VNC URL (RANCH-79). The VNC URL embeds a 15-minute token signed
  for one session. It opens the pool's one display, so it is handed out
  only to the session that holds the display (see "One session at a time"
  above): forward it to the person whose session it is, and to nobody else.
