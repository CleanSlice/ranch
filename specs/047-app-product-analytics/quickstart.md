# Quickstart: validating product analytics in the app console

How to prove spec 047 works. Settings: `contracts/config.md`; what is sent:
`data-model.md`; consent UI: `contracts/ui.md`.

## Prerequisites

- A local stack as in `AGENTS.md` ("Run Ranch locally"): API and the `app`
  dev server.
- For runs 2–4, an analytics project of your own: a test project on any
  instance of the service, its ingest key, cookieless tracking enabled in its
  settings. Never the team's production project from a laptop.

## 1. Off by default (Story 3, SC-003)

1. Start `app` with neither `NUXT_PUBLIC_ANALYTICS_*` set.
2. In a browser, open `/`, `/install`, `/register`, sign in, open `/agents`
   and a chat.
3. Expected: the network panel shows no request to an analytics host and no
   analytics chunk is loaded; no consent banner; nothing in the console log.
4. `git grep -nE "phc_[A-Za-z0-9]{8,}"` and a grep of `app/.output` after
   `bun run build` find nothing.

## 2. Cookieless before an answer (Story 1, FR-004)

1. Set both variables to your test project and restart `app`.
2. Open `/?utm_source=test&utm_campaign=q` in a fresh private window. Do not
   answer the banner. Open `/install`, then `/register`.
3. Expected: page views arrive with `$pathname` `/`, `/install`,
   `/register`, `locale: en`, `utm_source: test`; the requests carry no
   persistent id; `localStorage` and cookies hold nothing of the SDK except
   its consent state.
4. Repeat with `/ru/install`: `$pathname` `/install`, `locale: ru`.

## 3. Consent, identity, sign-out (Stories 2 and 4)

1. Allow in the banner, register a new account.
2. Expected events in order: `signup_viewed`, `signup_submitted`,
   `signup_completed`, each with the same `distinct_id`, then identified as
   the account's id with person property `role` and no email or name.
3. Start a chat, create an agent from a template, share it, pin it: one
   `chat_started`, `agent_created`, `agent_shared`,
   `agent_pinned`.
4. Open `/chats/<id>` and `/share?token=<t>`: `$pathname` `/chats/:id` and
   `/share`, and no request body contains the id or the token.
5. Sign out: the next page view has a new anonymous `distinct_id`.
6. Withdraw from the profile switch: the SDK's stored id is gone; later views
   are cookieless. Allow again from the landing footer link.

## 4. Service down (FR-013)

Point `NUXT_PUBLIC_ANALYTICS_HOST` at `https://127.0.0.1:9` and repeat run 2:
pages load as in run 1, no error toast, nothing reported to error tracking.

## 5. Automated checks

```bash
cd app && bun test slices/analytics
cd app && npx nuxt typecheck
bun run i18n:check && bun run locale:check && bun run route:check
```

The e2e script in `specs/047-app-product-analytics/e2e/` runs 1–3 with
Playwright against a stub collector on localhost that records request
bodies, and fails on any body containing an id, a token, an email or a `@`.

## 6. Visual check (mandatory for UI)

Banner, footer link and profile switch at 390 px and 1440 px, light and dark,
`en` and `ru`; screenshots in the scratchpad, not in the repository.
