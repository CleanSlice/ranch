# browser-pool image

Custom Chromium pool image for the ranch platform. Adds JWT-gated noVNC
live takeover on top of `ghcr.io/browserless/chromium`.

## What this fixes

The upstream browserless image:

1. Starts `Xvfb :99 -nolisten tcp -nolisten unix`, so no sidecar can attach
   x11vnc to the display.
2. Exposes no `/live` route — `ENABLE_LIVE=true` is a no-op in the open-source
   build (the live view is a Browserless Cloud feature only).

Ranch-api mints VNC URLs at `/live?id=<sessionId>&token=<JWT>`. Without this
image, those URLs return `404 No route or file found for resource GET: /live`
straight from browserless's Fastify 404.

## Layout

| File             | Role                                                                  |
| ---------------- | --------------------------------------------------------------------- |
| `Dockerfile`     | Layers x11vnc, websockify, novnc, and the auth-proxy on browserless.  |
| `start.sh`       | Overrides browserless's entrypoint — Xvfb without `-nolisten`, then x11vnc + websockify + auth-proxy + browserless. |
| `auth-proxy.mjs` | Node service on :7900. Verifies the ranch-api JWT on `/live` and `/websockify`, serves noVNC static from `/usr/share/novnc`. |
| `view-rule.mjs`  | The rule the proxy asks: which session's link is honoured, and when a view is closed. No dependencies; checked by `scripts/browser-pool-view.test.ts`. |
| `verify-vnc.mjs` | Run against a live image: a picture check, and with `VERIFY_RULE=1` the rule check. |
| `package.json`   | Single dep: `ws` (WebSocket bridge between browser and websockify).   |

## Request flow

```
Telegram link → https://browser.ranch.cleanslice.org/live?id=<sid>&token=<JWT>
                       │
                       ▼ Ingress: /live → service port 7900
                  auth-proxy verifies JWT (HS256 / JWT_SECRET, scope=browser:vnc)
                       │ 302
                       ▼
                  /vnc/vnc.html?autoconnect=1&path=websockify?token=<JWT>
                       │
                       ▼ noVNC opens WS to /websockify?token=<JWT>
                  auth-proxy verifies again → bridges to ws://127.0.0.1:6080
                       │
                       ▼
                  websockify → x11vnc → Xvfb :99 → Chromium
```

CDP traffic from runtime agents is unaffected — `/chromium`, `/json/*`,
`/sessions`, and the rest still go to browserless on port 3000.

## Tenancy: one display, one session at a time

All sessions on a pod share one Xvfb display, and a view is that display
with its keyboard and mouse. Until the image has a display per session, the
pool is a queue (RANCH-79):

- ranch-api lets one person's session hold the display at a time and makes
  the next person wait (`api/src/slices/browser/README.md`). It marks every
  link with `ord`, the moment its session took the display.
- The proxy honours the session with the latest mark. A link of an earlier
  session answers `409`; when a later session takes the display, the views
  open for others are closed; a view is closed when its link expires.
  `/live` requires `id`, and it must be the link's own session.
- x11vnc and websockify listen on `127.0.0.1` only. x11vnc has no password,
  so before this any pod of the cluster could open the display around the
  proxy.

Either half works with the other one old. A new API with an image built
before this rule still queues people; the old proxy does not close a view
at expiry or turn an earlier link away. A new image with an older API reads
a link without `ord` by when it was issued: the link issued last wins,
which for one session at a time is what happened before. The one thing an
older setup can lose with the new image: a custom
`BROWSER_POOL_VNC_URL_TEMPLATE` that leaves `{sessionId}` out of the
`id` parameter is refused.

Limits: which session is current is kept in the proxy's memory, so after a
pod restart the first link presented is let in; and the rule cannot hide
one browser from another on the same display, which is why the API starts
only one person's at a time. A display per session is the real fix and a
redesign of this image.

Check a running image, when nobody is signing in:

```sh
VERIFY_RULE=1 bun run ranch/k8s/browser-pool-image/verify-vnc.mjs
```

## Build & push

```sh
docker buildx build \
  --platform linux/amd64 \
  -t ghcr.io/cleanslice/browser-pool:latest \
  --push \
  ranch/k8s/browser-pool-image
```

The k8s manifest (`ranch/k8s/deploy/50-browser-pool.yaml`) already points
at `ghcr.io/cleanslice/browser-pool:latest` with `imagePullPolicy: Always`,
so a rolling pod restart picks up the new image:

```sh
KUBECONFIG=~/.kube/ranch-dreamvention \
  kubectl -n platform rollout restart statefulset/browser-pool
```

Smoke-test from your workstation once the pod is Ready:

```sh
# 1. Cause the agent to mint a VNC URL (e.g. trigger a 2FA flow in chat).
# 2. Open the link — you should see the Chrome window inside noVNC.
# 3. If you get 401, JWT_SECRET in ranch-secrets has drifted from the one
#    the API container reads. Both must match.
```

## Local iteration without pushing

```sh
docker build -t browser-pool:dev ranch/k8s/browser-pool-image
docker run --rm -p 3000:3000 -p 7900:7900 \
  -e TOKEN=devtoken \
  -e JWT_SECRET=dev-secret-change-me \
  browser-pool:dev
```

Then hit `http://localhost:7900/live?id=test&token=<a JWT you sign with the
same secret>`. The value above is the development value, which a local API
signs with when its `api/.env` sets no `JWT_SECRET`. A fresh clone gets a
generated one there: pass that value here instead, so a token minted by the
local API verifies against this container.
