# Growth page

The admin console's **Growth** page (Owner and Admins) follows one goal: new
GitHub stars by a date. It shows how far along the goal is against a weekly
plan, what the site, GitHub and npm saw, and what the team did to grow. The
Ranch assistant reads the same figures with `get_growth` and logs activities
with `log_growth_activity`.

## Where each figure comes from

| Figure | Source | Kept |
|---|---|---|
| New stars, plan to date, weekly actuals | GitHub stargazers with the date each star was given | Rebuilt from the full list on every run |
| GitHub visitors, conversion | GitHub traffic (`traffic/views`, daily uniques) | A row per day; GitHub only answers the last 14 days |
| GitHub referrers | GitHub traffic (`traffic/popular/referrers`) | One snapshot per day, last 14 days as GitHub counts them |
| Site visitors, clicks to GitHub, video, demo questions, install prompt copied, site sources | The site's product analytics (the landing events in [analytics.md](analytics.md)) | A row per day, days cut in the goal's time zone |
| npm downloads | `api.npmjs.org/downloads/range` | A row per day |

"GitHub visitors" is the **sum of daily unique visitors** GitHub reports, not
unique visitors over the week: GitHub does not give the latter. The card
follows the period switch and names the days its sum covers: GitHub keeps 14
days, so a goal that began before the first collection has no visitors for its
first days. Conversion is new stars divided by that sum, counting only the
stars of days that have visitors.

GitHub publishes a day's traffic late. Today and yesterday (UTC) stay without
a figure until it does, so the sum ends at the last published day. An older
day GitHub leaves out had no visitors and counts as 0.

"Install prompt copied" is one total over the three places the prompt is
copied from: the hero, the closing section and the install guide. It drops at
v0.3.213: until then copied shell commands were part of it.

The funnel is not a strict subset: stars also come from links that skip the
site, so the last step can be larger than the clicks before it.

## Connecting the sources

Settings → Growth, all optional:

- **Repository** (`owner/name`) and a **GitHub token**. Stars need only read
  access. Traffic and referrers need **push access** to the repository; without
  it they show "Not connected". An empty token falls back to the GitHub PAT of
  Settings → GitHub.
- **Analytics host**, **project id**, a **personal API key** with `query:read`,
  and the **site host** whose page views count. Test accounts are filtered out.
  The analytics host is where the key goes, so only the Owner changes it, and
  it is called under the outside-address rule: a host inside the cluster
  network has to be listed in `security.internal_hosts` first. A visit source
  that is not a short plain name (letters, digits, `. _ ( ) -`) is counted as
  "(other)", since anyone can type one into a link.
- **npm package**.
- **Nightly run**, `HH:MM` in the goal's time zone (default 00:40).

The two keys are secrets: stored write-only, never sent back to a browser or
to the assistant.

## Collection

Once a day after the nightly time, and on **Refresh now**, every connected
source is collected in turn. One failing source does not stop the others; the
tracker's footer shows each source's last good time or, after a failure, why
in plain words (a bad token, no push access, a rate limit with the time it
lifts, a source that did not answer). Only one collection runs at a time. Run
records older than 90 days are deleted.

"Not connected" means the setting is missing; it is never shown as zero.

## The goal and the plan

The goal is a start date, an end date, a target and a time zone. Weeks run
Monday to Sunday in that zone and are labelled W1…Wn. Each week's plan is the
cumulative figure the week should end on; a week without one carries the last
planned figure before it. "Plan to date" is the current week's plan.

Why stars are rebuilt while the rest is kept by day, and why the goal carries
its own time zone: `api/src/slices/growth/ADR.md`.
