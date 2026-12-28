# Product analytics

Applies to whoever runs a Ranch installation and to whoever changes what the
`app` console counts. The feature is RANCH-56; its spec is
`specs/047-app-product-analytics/`, the decision record
`app/slices/analytics/ADR.md`.

## What this is

The `app` console can send page views and a short list of named events to a
product analytics service that speaks the PostHog protocol (a self-hosted
PostHog, or PostHog Cloud). The team uses it to see traffic, where visitors
come from, how many of them sign up, and which parts of the console are used.

It is **off until an installation turns it on**. No destination and no key
are committed to this repository or baked into the image, so a checkout, a
local run, a fork and every other installation send nothing, load no
analytics script and show no consent banner. The `admin` console has no
analytics at all.

## What is counted

| Counted | Never sent |
|---------|------------|
| A page view: the route's pattern (`/agents/:id`), the language (`locale`), the referrer, campaign tags (`utm_source`, `utm_medium`, `utm_campaign`, `utm_term`, `utm_content`) | The real address: ids, chat ids, share tokens, any other query parameter |
| `signup_viewed`, `signup_submitted`, `signup_completed`, `login_completed` | What was typed in a form: name, email, password |
| `chat_started`, `agent_created`, `agent_shared`, `agent_pinned` | Message text, agent names and instructions, template names, files, knowledge |
| On the landing page, for the admin Growth page (RANCH-89): `github_clicked` with `place` (`hero`, `header`, `menu`, `footer` or `closing`), `video_opened` (first play), `video_finished`, `demo_question_sent` (a question to the demo agent), `install_prompt_copied` with `place` (`hero`, `closing` or `guide`); a copied shell command is not counted | Where the visitor went on GitHub, what they asked the demo agent, the copied text |
| Browser notifications (RANCH-112): `notifications_enabled`, `notifications_blocked` (the browser refused), `notification_opened` with `reason` (`replied`, `needs_you` or `failed`) | Which agent it was about, the text of the notification, how many were shown |
| After consent and sign-in: the account's id and its role | Email, name, any other person property |

There is no session recording, no automatic click capture, no heatmap, no
survey, no exception capture and no feature flag. All of them are switched
off in code, so a setting on the analytics service cannot turn one on for
this console. A last filter in the browser (`scrubEvent`) cleans every
address the SDK adds on its own and drops any event that is not on the list.

The chat widget that other websites embed is the Bridle SDK, a separate
script. It never carries analytics, whatever this setting says.

## Consent

A visitor who has not answered the banner, and a visitor who declined, is
counted without anything stored in the browser: the service derives a daily
anonymous id on its side, so two visits on different days are not linked.
"Allow" lets the console remember the browser between visits and, after
sign-in, tie its events to the account id. The answer is kept in the browser
(`ranch.analytics.consent`); the landing footer ("Analytics settings") and
the profile page change it at any time. Withdrawing removes the stored id.

The analytics project must have **cookieless tracking enabled** in its
settings (PostHog: Settings → Project → Web analytics → *Enable cookieless
tracking*). Without it the service drops every event sent before consent.

## Turning it on

Two run-time variables of the `app` container. They come from a secret in the
`platform` namespace; `k8s/platform/app/deployment.yaml` references it as
optional, so a cluster without it starts with analytics off.

**The usual way, for the Ranch production**: the **Ops - analytics (prod)**
workflow (`.github/workflows/ops-analytics.yaml`).

1. Once, add two repository secrets under Settings → Secrets and variables →
   Actions: `ANALYTICS_HOST` (the service's `https://` address) and
   `APP_ANALYTICS_KEY` (the project's `phc_` ingest key).
2. Actions → *Ops - analytics (prod)* → Run workflow → `enable`.

It writes the cluster secret from those two, adds the reference to the app
deployment if the cluster does not have it yet, restarts the app, and prints
which keys are present and which image runs — never a value. `status` only
looks; `disable` deletes the secret and restarts.

**By hand**, for a cluster the workflow does not reach:

```bash
kubectl -n platform create secret generic ranch-analytics \
  --from-literal=HOST='https://<your analytics host>' \
  --from-literal=APP_KEY='<the project ingest key, phc_...>'

kubectl -n platform rollout restart deploy/ranch-app
```

| Variable | Meaning |
|----------|---------|
| `NUXT_PUBLIC_ANALYTICS_HOST` | Where events go. `https://` only (plain `http://` is accepted for `localhost`). Empty or invalid = off. |
| `NUXT_PUBLIC_ANALYTICS_KEY` | The project's ingest key (`phc_…`). Anything else = off. |

Both reach every browser by design — the browser is what sends. The ingest
key can only write events, never read them. **Never put a personal API key
here**: one that does not start with `phc_` is refused, and the console stays
off.

Type the values into the command, or read them from a file outside the
repository. Do not put them in a manifest, a ticket or a pull request:
`scripts/analytics-off.test.ts` (`bun run test:scripts`) fails on a committed
key or on a manifest that writes the host out.

## Turning it off

Delete the secret, or its keys, and restart the deployment. Nothing else
depends on it.

## Keeping agents and the team out

A visitor who never answers the banner is still counted, and a coding agent
never answers it. The SDK drops browsers that say they are automated
(`navigator.webdriver`, a headless user agent), but the Playwright browser
agents use for visual checks says neither, so its visits are counted as
people's. Every visit to production made to check something is a fake visitor,
and a test sign-up there is a fake conversion.

- **The marker.** Open the console once with `?analytics=off` (any page, for
  example `https://<site>/?analytics=off`). The browser keeps it in
  `localStorage` (`ranch.analytics.off`), and from then on the console never
  loads the analytics SDK there and sends nothing. The page looks the same: the
  banner and its answer behave as for anyone else. `?analytics=on` removes the
  marker. A browser profile that is reused, as the Playwright MCP's is, needs
  it only once; a fresh profile or a private window needs it again.
- **Agents check production without a browser.** UI checks run on a local
  console, where analytics is off. Whether production is up is a `curl` or an
  HTTP check, which runs no script and is never counted. When production has to
  be opened in a browser, the first address is `/?analytics=off`. Nobody signs
  up, creates agents or leaves other test data on production.
- **The team's own accounts** are marked as internal in the analytics project,
  whose "filter out internal and test users" is on by default; that covers
  visits after sign-in and "Allow", not the anonymous ones the marker covers.

## Checking that it works

Without a browser, after the restart: the landing's HTML carries the
analytics address, so `curl -s https://<site>/ | grep -o 'analyticsHost:"https'`
finding it means the setting reached the console. In the analytics project,
page views of the site keep arriving from real visitors within the hour.

The full check of what is sent, from the banner to `chat_started` tied to an
account, runs against a local stand-in for the service:
`specs/047-app-product-analytics/quickstart.md`. Do not repeat it on
production: every page it opens there is counted.

## Changing what is counted

A new event is one line in `app/slices/analytics/domain/events.ts`, the closed
catalogue; a name that is not there does not compile at a call site and is
dropped in the browser if sent anyway. Only `github_clicked` (`place`),
`install_prompt_copied` (`place`) and `notification_opened` (`reason`) take a
property, a union of fixed strings; any property added later is a boolean or
such a union, never free text. Call `trackEvent('<name>')` from the store action that owns the action,
not from a button, so it is counted once.

If what is collected changes in a way a visitor should be asked about again,
bump `CONSENT_VERSION` in `app/slices/analytics/domain/consent.ts`: every
stored answer then reads as unanswered and the banner comes back.
