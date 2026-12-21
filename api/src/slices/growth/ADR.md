# Growth: what is stored, and in which time zone

RANCH-89, spec 051. Operator guide: `docs/operations/growth.md`.

## Stars are rebuilt; everything else is kept by day

GitHub gives the date of every star (`application/vnd.github.star+json`), for
as far back as the repository goes. A count kept by day would only drift from
it (an unstar, a missed run), so each run rebuilds the `github_stars` day rows
from the full list in one transaction, and the stars figures are always the
list's.

Traffic, referrers, site analytics and npm are the opposite: GitHub answers
only the last 14 days of traffic, and the other two are asked per day. What
is not saved is gone, so each run upserts its day rows (`GrowthDay`, one row
per date and source) and the history grows from them. A figure that was never
collected is `null`, never `0`.

This follows `docs/statistics.md`: the stars are read where they are kept
(GitHub's list); only what nothing keeps by time gets a table.

## The goal carries its own time zone

Weeks, "today" and "day 4 of 7" belong to the people running the goal, not to
the server or to each viewer's browser, so the goal stores an IANA zone and
every week boundary is cut there. GitHub's traffic days are UTC days, so the
14-day chart says "days in UTC" instead of pretending otherwise.
