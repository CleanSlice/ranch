# Research: Growth dashboard (RANCH-89)

Decisions the plan depends on, each with what it replaced.

## R1. Where the figures come from

| Figure | Source | Window the source keeps |
|---|---|---|
| Stars, total and per day | GitHub `GET /repos/{owner}/{repo}/stargazers` with `Accept: application/vnd.github.star+json` (every stargazer with `starred_at`, 100 a page) | All current stargazers |
| GitHub views and unique visitors per day | GitHub `GET /repos/{owner}/{repo}/traffic/views?per=day` | 14 days |
| GitHub referrers | GitHub `GET /repos/{owner}/{repo}/traffic/popular/referrers` | Top 10, last 14 days, one total each |
| Site visitors, sources, events | The installation's product analytics (PostHog), a HogQL query through `POST {host}/api/projects/{id}/query/` | The analytics project's retention |
| npm downloads per day | `GET https://api.npmjs.org/downloads/range/{start}:{end}/{package}` | 18 months, public, no key |

- **Decision**: rebuild the star curve from `starred_at` on every collection and keep it as day rows (replaced whole each run); keep GitHub traffic, analytics and npm days as collected rows.
- **Rationale**: the stargazer list is complete history, so days before the first run are rebuilt (spec edge case "first collection mid-goal"). GitHub traffic is the one figure GitHub forgets after 14 days, and the reason the slice keeps day rows at all (docs/statistics.md: a table only for what nothing keeps by time).
- **Alternatives**: store the repository's `stargazers_count` once a night — rejected: it cannot rebuild the past and drifts when a run is missed.
- **Note**: the list holds *current* stargazers. Someone who unstars drops out of it, so a past day's gain can fall later; the spec's "negative week" is the visible form. SC-002 holds by construction: the sum of the list is the count.
- **Cost**: 1 000 stars are 10 pages, far below GitHub's 5 000 calls an hour.

## R2. Which GitHub token

Traffic needs push access to the repository; stargazers need any token
(unauthenticated is limited to 60 calls an hour per address).

- **Decision**: a new secret setting `growth.github_token`; when it is not set, the existing `integrations.github_pat` is used.
- **Rationale**: an installation's PAT often already has push on its own repository, so most need nothing new; one that keeps a narrower PAT for agents gives Growth its own.
- **Alternatives**: always `integrations.github_pat` — ties an agent credential's scope to a dashboard. A GitHub App — too much for one read.
- A 403 on traffic is reported as "the token cannot read traffic (needs push access)", not a generic failure.

## R3. Site analytics: what exists and what has to be sent

The public site is the `app` console's landing
(`app/slices/common/components/landing/*`: header, hero, video, install, cta,
footer, agent dock). It already counts page views (spec 047) and already tags
its repository links with a place (`RepoLinkPlace = 'hero' | 'header' |
'menu' | 'footer'`, `app/slices/common/utils/githubStars.ts`). It sends no
named event for a GitHub click, the video, the demo agent or the install prompt.

- **Decision**: add five events to the closed catalogue `app/slices/analytics/domain/events.ts`: `github_clicked` (property `place`: `RepoLinkPlace` plus `'closing'` for the cta block), `video_opened`, `video_finished`, `demo_question_sent`, `install_prompt_copied`. Each is sent through `trackEvent()` by the component or store that owns the action; no free text.
- **Rationale**: the design's funnel and weekly figures are these events; a union-typed property is the shape the catalogue allows.
- **Alternatives**: GitHub's referrer list — it carries no query string, so `utm_medium` never reaches it and the split by place cannot come from GitHub.
- Site visitors = distinct persons with `$pageview` on `growth.site_host`; sources = `utm_source` when present, else `$referring_domain`, else `(direct)`. Internal and test users are excluded (`filterTestAccounts: true`, the project's default since RANCH-87).
- This makes RANCH-89 `[ADMIN][APP]`: the dashboard is admin, the events are app.

## R4. Analytics credentials

- **Decision**: settings `growth.posthog_host`, `growth.posthog_project_id`, `growth.site_host` (plain) and `growth.posthog_api_key` (secret: a personal API key with `query:read`).
- **Rationale**: Constitution III — the key is read by `api/` only and kept as a secret setting, like `integrations.github_pat`; never in `runtimeConfig.public`. The browser's analytics key is a write-only project key and cannot query.
- **Alternatives**: environment variables — every integration credential the console edits lives in settings, and an admin connects it without a redeploy.

## R5. Scheduling

The API is one process (hub, chat and MCP state in memory; one replica). Every
periodic job in it is a `setInterval` in a service (`chatInsight.service.ts`,
`agentStatus.service.ts`); there is no `@nestjs/schedule`.

- **Decision**: `GrowthCollectorService` checks every 10 minutes whether today's run (setting `growth.run_at`, default `00:40`, the goal's time zone) is due and not done; Refresh now calls the same `collect()`. An in-memory flag plus a `GrowthCollectRun` row with no `finishedAt` keeps one run at a time; a row left open by a crash counts as failed after 15 minutes.
- **Rationale**: the existing pattern; a run within 10 minutes of its time changes no figure on the page.
- **Alternatives**: `@nestjs/schedule` — a new dependency for one job. A Kubernetes CronJob — a second deployment, and Refresh now still needs the in-process code.

## R6. Time zone and weeks

Installation statistics count UTC days for everybody (spec 038, FR-029), so
there is no installation time zone setting to reuse.

- **Decision**: the goal carries its own time zone (IANA name, default `UTC`), set with the goal and shown in the header. Weeks start on Monday in it; "today", days left and the This week card follow it. GitHub traffic days are UTC as GitHub returns them, and the 14-day chart says so (FR-015). Stars, analytics and npm days are cut in the goal's zone.
- **Rationale**: the design shows a zone; growth work is planned in the team's calendar week, and the zone belongs to the goal, not to the installation's statistics.
- **Alternatives**: UTC always, as installation statistics do — a Monday post at 01:00 Kyiv would land in the previous week.

## R7. Charts in the admin console

The admin console has shadcn-vue components (`#theme/components/ui/*`: card,
tabs, table, badge, button, input, select, sheet, tooltip) and `@unovis/vue`.
The one custom chart (`admin/slices/agent/agent/components/agent/load/Chart.vue`)
is drawn with plain elements, because unovis gives no hook on one bar and
tests read attributes per bar.

- **Decision**: the stars chart is a plain SVG (lines, markers, one focusable hit area per week); the 14-day chart is two rows of divs, as the design and `load/Chart.vue` do. Colours come from the theme's chart variables, mapped to the design's orange (stars), blue (visitors) and violet (activities).
- **Alternatives**: unovis `VisXYContainer` — loses per-point keyboard focus and the text labels FR-016 asks for.

## R8. Export

- **Decision**: the API answers `GET /growth/export.csv` with `text/csv`, built from the same week rows as the page; the admin console fetches it with the session token and saves the blob.
- **Rationale**: one definition of a week row. Values are quoted per RFC 4180, and a note starting with `=`, `+`, `-` or `@` is prefixed with `'` so a spreadsheet does not run it as a formula.

## R9. Licence boundary

- **Decision**: core (`api/src/slices/growth`, `admin/slices/growth`), Apache-2.0; no new dependency.
