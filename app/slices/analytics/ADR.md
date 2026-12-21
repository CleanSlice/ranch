# Product analytics is off by default, cookieless until consent, and closed (ADR)

**Date:** 2026-12-11
**Ticket:** RANCH-56
**Status:** accepted

## Problem

The team wants to know how the `app` console is used: traffic, where it comes
from, how many visitors sign up, which parts of the console people use. It
does not want Google Analytics: the data would sit with a third party, and it
would follow visitors who never agreed to it.

Every install of Ranch runs the same image: the public site, a second
production, forks, staging clusters, laptops. Whatever the image does, all of
them do. And the console is where people talk to agents: much of what is on
screen is a conversation.

## Decision

- **Off until the install says so.** The console sends nothing, imports
  nothing and shows no banner unless `NUXT_PUBLIC_ANALYTICS_HOST` and
  `NUXT_PUBLIC_ANALYTICS_KEY` are both set at run time on the install's own
  deployment. Nothing is baked into the image, for the reason RANCH-45 learned
  with the Search Console code (`app/slices/seo/ADR.md`).
- **Self-hosted, PostHog protocol**, through the official browser SDK pinned
  to an exact version and imported after the page is shown, so an install with
  analytics off downloads none of it.
- **Cookieless until consent.** `cookieless_mode: 'on_reject'` with
  `opt_out_capturing_by_default`: a visitor who has not answered, or declined,
  is counted with a daily server-side id and nothing in the browser; "Allow"
  keeps an id between visits, and after sign-in ties it to the account id and
  role. Nothing else about a person is sent.
- **No automatic capture.** Autocapture, recordings, heatmaps, surveys,
  exception capture, flags and remote config are switched off in code. Their
  text is conversations, and a setting on the service side must not be able
  to switch them back on.
- **A closed catalogue of events.** Eight named events, defined once in
  `domain/events.ts`, with no free-text properties, sent from the store
  actions that own them. Page views are built from the route pattern, never
  the address. `scrubEvent` is the last filter over everything the SDK adds.

## Alternatives

- **Google Analytics.** What the task replaces: third-party data, no
  cookieless counting without consent tooling of our own.
- **The service's hosted snippet in the head.** Loads on every install unless
  template code gates it, from a third-party origin, outside review.
- **Autocapture with masked areas.** Every new component would need its own
  judgement of what is safe to capture; one missed class sends a chat.
- **`cookieless_mode: 'always'`.** Ignores consent: no returning visitors and
  no identification after sign-in.
- **Gating the whole SDK behind consent.** Loses everyone who does not answer
  the banner, which is most visitors.

## Consequences

- Ad blockers hide part of the traffic. If the first week on the public install
  shows more than 10% missing against the web server's own count (SC-001),
  the follow-up is an ingest proxy on the console's own address; the setting
  already allows pointing the host at one.
- The analytics project must have cookieless tracking enabled, or it drops
  every event sent before consent (`docs/operations/analytics.md`).
- A new event or property is a code change that a reviewer sees.
- The admin console has no analytics; adding it later is the same switch in a
  slice of its own.

## Addendum: an opt-out marker for agents and the team (RANCH-87, 2026-12-21)

**Problem.** Counting before consent counts coding agents, which never answer
the banner. The SDK's bot filter drops browsers that report `navigator.webdriver`
or a headless user agent, but the Playwright browser agents use for visual
checks reports neither. In the first ten days on production the only sign-up
on record was an agent's test registration.

**Decision.** `?analytics=off` on any address stores `ranch.analytics.off` in
`localStorage`; with it the plugin returns before importing the SDK, so that
browser sends nothing, ever. `?analytics=on` removes it, so a teammate can undo
it without developer tools. The banner and the stored answer are read as
before, so a marked browser renders the page exactly as a visitor's does. The
marker is paired with a rule for agents (`CLAUDE.md`, *Product analytics*) and
with the analytics project's internal-users filter for the team's accounts.

**Alternatives.** A guard on `navigator.webdriver` repeats what the SDK already
does and misses Playwright. Tagging agent events with a property instead of
dropping them keeps them in every chart that forgets the filter. Heuristics
(viewport equals screen, typing speed) misfire on real people.

**Consequences.** Only agents that follow the rule, and browsers that once
opened the marker, are kept out; a fresh profile needs it again. Nobody outside
the team has a reason to set it, and one who does only removes their own visits.
