# Research: product analytics for the app console

Facts were read from the code on `main` at `84076808` and from the analytics
SDK's current documentation on 2026-12-11. The state of the team's analytics
installation was read through its API on 2026-12-09 and is summarised on the
task, not here: this repository does not name it.

## R1. Which SDK, and how it is loaded

**Decision**: the official browser SDK, `posthog-js`, pinned to an exact
version, loaded with a dynamic `import()` from a client-only plugin, only
after the plugin has decided analytics is on.

**Rationale**: an install with analytics off downloads nothing (FR-001,
SC-003, SC-005: zero cost when off). Bundling the npm package rather than
loading the service's hosted script keeps the code reviewed and versioned
with the console and leaves no third-party script origin to allow. The
library is on the order of 50 KB compressed; loaded after hydration it is off
the critical path of the first paint.

**Alternatives considered**:
- `@nuxt/scripts` (`useScriptPostHog`): pulls in a module for one script and
  loads the hosted snippet; nothing else in the console uses it.
- The hosted snippet in the head: runs on every install unless gated in
  template code, loads from a third-party origin, and is outside review.
- Google Analytics: the reason for the task is not to use it (spec Context).

## R2. Cookieless before consent, storage after

**Decision**: `cookieless_mode: 'on_reject'` together with
`opt_out_capturing_by_default: true`. Accepting calls `opt_in_capturing()`;
declining or withdrawing calls `opt_out_capturing()`.

**Rationale**: in `on_reject` mode the SDK sends nothing until the visitor
answers, which would lose every visitor who ignores the banner. With
`opt_out_capturing_by_default` a visitor who has not answered counts as
opted out, and in `on_reject` an opted-out visitor is counted cookielessly
at once. That is exactly FR-004: counted before an answer and after a
refusal, never followed. After acceptance the SDK keeps its id in its own
storage (FR-005, Story 1 scenario 3).

The service drops cookieless events unless cookieless tracking is enabled in
the analytics project's settings. The team's project already has it on
(other products use the same mode); `docs/operations/analytics.md` tells
other operators to switch it on.

**Constraint from the docs**: `reset()` returns consent to the default, so
the order on sign-out is `reset()` first, then re-apply the stored choice.

**Alternatives considered**:
- `cookieless_mode: 'always'`: ignores consent, so no returning visitors and
  no identification after sign-in, and the docs advise against `identify()`
  in it.
- Gating the whole SDK behind consent: no counting before an answer, against
  FR-004, and the vendor's docs advise against it.

## R3. What is switched off in code

**Decision**: `autocapture: false`, `capture_pageview: false` (manual, R4),
`capture_pageleave: false`, `disable_session_recording: true`,
`capture_performance: false`, `capture_heatmaps: false`,
`capture_dead_clicks: false`, `capture_exceptions: false`,
`disable_surveys: true`, `advanced_disable_flags: true`,
`person_profiles: 'identified_only'`.

**Rationale**:
- The project's own settings have replay, autocapture and heatmaps on for
  other products. The docs say replay and autocapture run only when both the
  code and the project keep them on, and that explicit init values win for
  heatmaps, web vitals and exceptions, so the code is what guarantees FR-007a
  and FR-011.
- Autocapture records element text, and in this console that text is chat.
  Named events (R5) answer the spec's questions without it. Turning it off is
  a rule; masking selected areas would be a judgment made again in every new
  component (Principle VII).
- `advanced_disable_flags` stops the SDK from fetching remote config and
  flags, so nothing set on the service side can switch a capture back on.
- Exceptions already go to error tracking; sending them twice would split
  the truth.
- Page performance (FR-012 is a MAY) is off in v1: its events carry their own
  URL fields, which would need the same cleaning, for little gain over error
  tracking's own performance data. It can be enabled later behind the same
  `before_send`.

## R4. Page views and clean addresses

**Decision**: send `$pageview` manually from `router.afterEach` on the client,
built from the matched route's pattern, and run a `before_send` that cleans
every URL-shaped property of every event as a last guard.

**Rationale**:
- The pattern (`/agents/:id`) never carries an id. The actual path does, and
  `/share?token=…` carries a token that grants access (spec Edge Cases).
- The SDK fills `$current_url`, `$pathname`, `$referrer`,
  `$initial_current_url` and `$initial_referrer` from `window.location` on
  every event. `before_send` (`(event) => event | null`) may rewrite them; the
  docs show the rewrite of `$current_url` and do not list the others, so
  the plan's unit test asserts on the outgoing request body, not on the
  docs.
- Server rendering (RANCH-46): the plugin is `.client`, so the server sends
  nothing (FR-014). The first view is sent once after hydration by the
  plugin itself, because `afterEach` has already run for the initial route
  by then.
- The language prefix is removed from the path and sent as `locale`, so
  `/ru/agents` and `/agents` count as one page.

**Alternatives considered**: `capture_pageview: 'history_change'` sends the
raw address before any hook of ours sees the route, so cleaning would rest
on `before_send` alone, with no route pattern to rebuild the path from.

## R5. Named events

**Decision**: a closed catalogue in `app/slices/analytics/domain/events.ts`
(`data-model.md`), sent through one `track(name, props)` function whose
types accept only the catalogue's names and property unions. Callers:

| Event | Where |
|---|---|
| `signup_viewed` | `user/auth/pages/register.vue`, on mount |
| `signup_submitted`, `signup_completed` | `user/auth/components/auth/register/Provider.vue`, around `authStore.register()` |
| `login_completed` | `user/auth/components/auth/login/Provider.vue`, after `authStore.login()` |
| `chat_started` | `bridle/stores/bridle.ts`, `startNewChat()` on success |
| `agent_created` | `agent/stores/agent.ts`, `create()` on success |
| `agent_shared` | `share/stores/share.ts`, `share()` on success |
| `agent_pinned` | `agent/stores/agent.ts`, `setPinned(id, true)` on success |

**Rationale**: a fixed list is reviewable and cannot carry text by accident
(FR-009, FR-010). Calling from the store action (not the button) counts the
action once, whichever component triggered it. `track()` is a no-op when
analytics is off, so callers need no condition.

**Twin consoles**: `bridle`, `share` and `user` are twin slices. The calls
are app-only; the admin twins get no call because admin is out of scope. The
PR states this per file.

## R6. Identity after sign-in

**Decision**: a watcher on `auth.user?.id` inside the analytics plugin, the
way the Sentry plugin and `accountScope.client.ts` watch it. With consent:
`identify(user.id, { role })` on an id; `reset()` and re-apply the choice on
`null` or on a different id. Without consent: nothing.

**Rationale**: the id is the console's own opaque UUID; role is the only
person property (FR-007). The watcher keeps the analytics slice from editing
the auth store or the account-scope plugin, both twin files.

## R7. The embedded widget

**Finding**: the widget that runs on other people's sites is the Bridle SDK,
served from its CDN or jsDelivr (`common/utils/embedSnippet.ts`). It is not
the app bundle and never loads this code. FR-003 holds by construction; the
landing's live preview of the widget runs inside the app's own page and is
counted as the landing's.

**Decision**: no code; a test asserts the embed snippet the landing writes
contains no analytics host, and the operator doc states it.

## R8. Ad blockers and an ingest proxy

**Decision**: v1 sends directly to `NUXT_PUBLIC_ANALYTICS_HOST`. No proxy.

**Rationale**: a proxy (a Nitro route forwarding to the host) moves every
event through the app pod and needs its own run-time target, size limits and
tests. SC-001's 10% tolerance is checked on the public install in the first
week; if blocking pushes it past that, the proxy is a follow-up task using
the SDK's `api_host` / `ui_host` split, which the setting already allows:
an operator can point `NUXT_PUBLIC_ANALYTICS_HOST` at a proxy of their own.

## R9. Where the code lives

**Decision**: a new app-only slice `app/slices/analytics/` (plugin, domain,
components, i18n). Touch points in other slices are one-line `track()` calls,
the footer link and the profile row.

**Rationale**: Principle I; a new slice that exists only in `app` carries no
twin obligation, while putting it in `setup` (a twin slice) would demand an
admin copy for a console that is out of scope.

## R10. Dashboard on the team's install

**Decision**: out of the repository. After the public install sends events,
create a "Ranch" dashboard in the team's shared analytics project, filtered
by the install's host, with the tiles from spec FR-015, using the team's
personal key from the secret store. Recorded on the task.
