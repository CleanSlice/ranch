# Contracts: Growth (RANCH-89)

All routes `@Roles(Owner, Admin)`; anyone else gets 403 and no body. Dates are
`YYYY-MM-DD`. Types are emitted by OpenAPI into the admin SDK; nothing here is
hand-written in the console.

## GET /growth

The whole page in one answer. Query: `period` = `week` | `goal` (default `goal`);
it scopes `figures`, `funnel` and `siteSources`.

```text
{
  goal: null | { startDate, endDate, target, timeZone, today, daysLeft, weeks },
  headline: { newStars, starsBefore, totalStars, planToDate, gap, neededPerWeek | null },
  thisWeek: { week: 'W4', day: 4, stars, plan | null, diff | null },
  githubWeek: { uniques | null, conversion | null, lastWeekConversion | null },
  figures: {                       // each: { value | null, lastWeek | null }
    siteVisitors, githubClicks, npmDownloads, installCopied, demoQuestions },
  stars: [ { week: 'W1', monday, plan | null, actual | null } ],   // cumulative
  activities: [ { id, date, channel, link | null, note, planned } ],
  days: [ { date, uniques | null, stars | null } ],                // 14 UTC days, oldest first
  funnel: { visitors | null, clicks: { hero, header, closing, footer, menu } | null,
            newStars, videoOpened | null, videoFinished | null },
  githubReferrers: { asOf | null, rows: [ { name, uniques } ] },   // top 5
  siteSources: [ { name, visitors } ],                              // top 5
  tracker: [ { week, monday, sunday, plan | null, actual | null, gained | null,
               status: 'on_track' | 'behind' | 'in_progress' | null,
               ghUniques | null, conversion | null, siteVisitors | null,
               clicks | null, topSource | null, npm | null, note | null } ],
  sources: [ { source, connected, lastOkAt | null, failed, error | null, retryAt | null } ],
  nextRunAt, collecting
}
```

`null` means "not collected or not connected", never zero (spec edge cases).
`goal: null`: everything else is empty and the page shows the goal form.

## PUT /growth/goal

Body `{ startDate, endDate, target, timeZone }` → the same shape as `GET /growth`.
400 when `endDate <= startDate`, `target < 1`, or the zone is unknown.

## PATCH /growth/weeks/:monday

Body `{ plan?: number | null, note?: string | null }` → the week's tracker row.
400 when `:monday` is not a Monday, `plan` is not a whole number `>= 0`, or the
note is longer than 500 characters.

## POST /growth/activities · PATCH /growth/activities/:id · DELETE /growth/activities/:id

Body `{ date, channel, link?, note }` (PATCH: any subset) → the activity.
400 on a link that is not `http(s)`, an unknown channel, or an over-long note.
DELETE → 204; 404 when it does not exist.

## POST /growth/collect

Starts a collection of every connected source and answers at once:
202 `{ collecting: true }`; 409 `{ collecting: true }` when one is already
running (the console treats both as busy). The console polls `GET /growth`
every 3 s while `collecting` is true.

## GET /growth/export.csv

`text/csv; charset=utf-8`, `Content-Disposition: attachment; filename="growth-<startDate>-<endDate>.csv"`.
Columns: Week, Dates, Plan (cum.), Actual (cum.), Gained, Status, GitHub visitors,
Conversion, Site visitors, Clicks to GitHub, Top source, npm, Notes.

## Agent tools (`api/src/slices/growth/growth.tool.ts`)

Audience `admin` (Owner, Admin), taken from the party the call is made for
(`requireOperator`), never from the agent's own token.

| Tool | Effect | Answers |
|---|---|---|
| `get_growth` | read | `headline`, `thisWeek`, `githubWeek`, `figures` for `period`, and the tracker row of an optional `week` (`W4` or a date in it). No setting, token or source error text. |
| `log_growth_activity` | write, not destructive, no `confirm` | `{ date?, channel, link?, note }` → the activity; `date` defaults to today in the goal's zone |

Editing plans and removing activities stay in the console (spec FR-025).

## App analytics events (catalogue `app/slices/analytics/domain/events.ts`)

| Event | Property | Sent by |
|---|---|---|
| `github_clicked` | `place`: `hero`, `header`, `menu`, `footer` or `closing` | every landing link built with `repoLink()` |
| `video_opened` | none | landing video, first play |
| `video_finished` | none | landing video, `ended` |
| `demo_question_sent` | none | landing agent dock, on send |
| `install_prompt_copied` | none | install block, on copy |
