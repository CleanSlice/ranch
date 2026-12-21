# Quickstart: checking the Growth dashboard (RANCH-89)

## Prerequisites

- Local stack as in `AGENTS.md` ("Run Ranch locally"): Postgres, API, admin console.
- After the schema change: `cd api && bun run generate`, then the SDK:
  `cd api && bun run generate:swagger && cd ../admin && bun run build:api`.
- An Owner or Admin account; a User account for the access check.

## 1. Logic (no network)

```bash
cd api && NODE_OPTIONS=--experimental-vm-modules npx jest src/slices/growth
cd app && bun test slices/analytics
```

Expected: week derivation (Monday start, goal zone), plan to date
interpolation, status rules, conversion, CSV escaping (formula prefix),
collector one-at-a-time and source isolation (one source throws, the others
write), stars rebuilt from a stargazer fixture equal the fixture's count.
Fixtures use a made-up repository (`example-org/example-repo`).

## 2. Empty and not connected

1. Open `/growth` with no goal → the goal form.
2. Save goal 2026-12-01 … 2027-02-28, target 1000, zone Europe/Kyiv → 13 weeks, all collected columns "—", every source "Not connected".

## 3. Collection with stubbed sources

The three source clients sit behind one gateway interface
(`growth/domain/growthSource.gateway.ts`); the collector specs drive it with
an in-memory gateway, and on a local stack the real clients run against a
test repository and analytics project an admin connects in Settings → Growth:

1. Refresh now → the button is busy, then figures appear and each source shows a time.
2. Make the stub answer 403 for traffic → GitHub traffic shows the push-access message; site and npm still update.
3. Refresh twice → no day is counted twice.

## 4. Editing and activities

1. Click W7's plan, type 500, Enter → "Saved W7 plan"; the chart's plan line moves. Type `-3` → not saved.
2. Log activity: tomorrow, Hacker News, `https://example.com/post`, "Show HN" → hollow marker, "planned".
3. Export CSV → 13 rows, notes included; a note `=1+1` comes out as `'=1+1`.

## 5. Access

- As a User: no Growth item in the sidebar; `GET /growth` → 403.
- In chat as an Admin: "how many stars this week against the plan?" → the page's figures. As a User → refused.

## 6. Visual check (mandatory)

Playwright on the local admin console, `/growth`, at 1440 and 390 px; console
with no errors, no failed requests. Compare with the design artboard; list
what differs in the task comment. Screenshots stay in the scratchpad.

App events: on the local app landing with analytics pointed at nothing,
check in the browser that clicking each GitHub link calls `trackEvent` with
its place (the analytics plugin logs in dev).
