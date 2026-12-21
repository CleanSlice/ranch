# Data model: Growth dashboard (RANCH-89)

Prisma schema in `api/src/slices/growth/growth.prisma`. All tables belong to the
`growth` slice; no other slice reads them. Calendar dates are `YYYY-MM-DD` strings, so a day never moves with the server's or a viewer's zone; the closed lists (sources, channels, run triggers) are checked in the domain (`growth.types.ts`) rather than as database enums.

## GrowthGoal

One row per installation (`id = 'current'`). Absent: the page asks for a goal.

| Field | Type | Rule |
|---|---|---|
| `id` | String @id | always `'current'` |
| `startDate` | String (`YYYY-MM-DD`) | first day counted |
| `endDate` | String (`YYYY-MM-DD`) | last day; `> startDate` |
| `target` | Int | new stars, `>= 1` |
| `timeZone` | String | IANA name, checked with `Intl.DateTimeFormat`; default `UTC` |
| `updatedAt`, `updatedById` | | who changed it last |

Weeks are derived, never stored: Monday of the week containing `startDate`
through the week containing `endDate`, numbered W1…Wn.

## GrowthWeek

The hand-entered part of a week. Keyed by the week's Monday, so a goal whose
dates move keeps each plan and note on its calendar week (spec edge case).

| Field | Type | Rule |
|---|---|---|
| `monday` | String @id (`YYYY-MM-DD`) | a Monday |
| `plan` | Int? | cumulative new stars planned by the week's end; `>= 0`; null = no plan entered |
| `note` | String? | up to 500 characters |
| `updatedAt`, `updatedById` | | for the "Saved W4 plan" line and the last-write-wins edge case |

A week with no plan draws no plan point; the plan to date uses the nearest
weeks that have one.

## GrowthDay

One row per day and source; a re-collected day replaces its row
(`@@id([date, source])`, upsert). `date` is the source's own day: UTC for
`github_traffic`, the goal's zone for the rest.

| Field | Type | Used for |
|---|---|---|
| `date` | String (`YYYY-MM-DD`) | |
| `source` | String, one of `github_stars`, `github_traffic`, `site`, `npm` | |
| `stars` | Int? | `github_stars`: stars gained that day (current stargazers by `starred_at`) |
| `views`, `uniques` | Int? | `github_traffic` |
| `visitors` | Int? | `site`: distinct persons with a page view |
| `githubClicks` | Json? | `site`: `{ hero, header, closing, footer, menu }`, each an Int |
| `videoOpened`, `videoFinished`, `demoQuestions`, `installCopied` | Int? | `site` |
| `sources` | Json? | `site`: `[{ name, visitors }]`, top 10 that day |
| `downloads` | Int? | `npm` |
| `collectedAt` | DateTime | |

Weekly figures are sums of day rows. Site visitors per week are summed from
days, the way the design's "sum of daily uniques" reads, and the footnote says
so for both GitHub and the site.

`github_stars` rows are rewritten whole on every successful stars collection
(delete + insert in one transaction), since the stargazer list is the source
(research R1).

## GrowthReferrers

GitHub's referrers, one snapshot per collection day, because GitHub only ever
returns "the last 14 days" as one total.

| Field | Type |
|---|---|
| `date` | String @id (`YYYY-MM-DD`) (the UTC day of the collection) |
| `rows` | Json: `[{ referrer, count, uniques }]` |

## GrowthActivity

| Field | Type | Rule |
|---|---|---|
| `id` | String @id (cuid) | |
| `date` | String (`YYYY-MM-DD`) | in the goal's zone |
| `channel` | String, one of `hacker_news`, `reddit`, `product_hunt`, `telegram`, `newsletter`, `article`, `release`, `youtube`, `x_linkedin`, `other` | |
| `link` | String? | `http:` or `https:` URL, up to 500 characters |
| `note` | String | up to 300 characters; may be empty |
| `createdById`, `createdAt`, `updatedAt` | | |

`planned` is not stored: an activity is planned while `date` is after today in
the goal's zone (FR-018).

## GrowthCollectRun

| Field | Type | Rule |
|---|---|---|
| `id` | String @id (cuid) | |
| `source` | `GrowthSources` | one row per source per run |
| `trigger` | enum: `schedule`, `manual` | |
| `startedAt` | DateTime | |
| `finishedAt` | DateTime? | null while running |
| `ok` | Boolean? | |
| `error` | String? | plain words, never a token or a response body |
| `retryAt` | DateTime? | from a rate limit's reset header |

Kept 90 days, then deleted by the collector: enough to see a month of nightly
failures, and the page only shows the latest per source.

## Settings (catalogue entries, group `growth`)

| Key | Secret | Meaning |
|---|---|---|
| `growth.github_repo` | no | `owner/name` |
| `growth.github_token` | **yes** | optional; falls back to `github.github_pat` |
| `growth.posthog_host` | no | analytics host, `https://…` |
| `growth.posthog_project_id` | no | |
| `growth.posthog_api_key` | **yes** | personal API key, `query:read` |
| `growth.site_host` | no | the landing's host, filters page views |
| `growth.npm_package` | no | e.g. `@scope/name` |
| `growth.run_at` | no | `HH:MM` in the goal's zone, default `00:40` |

A source is *connected* when its non-secret keys are set and, for GitHub and
PostHog, a token is available. `github_stars` needs only the repo.
