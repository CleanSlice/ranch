# An upgrade refuses to start only on what is already unsafe, never on a setting nobody has yet (ADR)

**Date:** 2026-12-21
**Ticket:** RANCH-79 (audit RANCH-43)
**Status:** accepted, on `main` since v0.3.176

## Problem

Several findings of the security audit could be closed by one line: do not
start without the setting. Every API recipe replaces the pod on restart (one
replica, `Recreate`), so a start that refuses is an outage, on this
repository's installation and again on every fork that catches up. The API
also had no single way to tell a released image from a developer's run:
`NODE_ENV` is `dev` on real installations.

## Decision

- **One predicate says "released build":** the baked `RANCH_VERSION` is
  present, any value (`api/src/slices/setup/releasedBuild.ts`). A run from
  source has none. Nothing security-relevant is gated on `NODE_ENV`.
- **A released build refuses to start on a state that is unsafe today:** a
  signing secret that is missing, empty or printed in this repository; a
  database whose secrets were sealed and no key, or another key, to open
  them. The refusal names the setting and changes nothing.
- **It does not refuse for a setting introduced by the upgrade.** The
  encryption key is opt-in: without it the API starts and keeps values as they
  are. A switch that is no longer honoured (certificate checking off) is
  ignored, not fatal. Stored rows that no longer pass a new rule are kept and
  handed out as before.
- **What it did not refuse, it says.** The start report lists each such thing
  by kind and name, never by value: in the log at start, on
  `GET /start-report` for the Owner, and through the assistant's tool.
- **A change that old clients cannot follow lands in steps:** accept the new
  proof and report who still arrives with the old one, release the client,
  and require the new proof only when the report is silent.

## Consequences

An upgrade to these releases stops only an installation that ran on a printed
signing secret. Setting a private one ends every token the old one signed, so
agents are restarted after the API; the release note says so. An installation
can stay unencrypted for as long as its operator does not set a key, and is
told at every start. The start rules are in `docs/guides/deploy.md` and
`docs/operations/sealed-secrets.md`.

## Not decided here

When the encryption key becomes mandatory, and when the agent hub stops
accepting its shared key alone: each is a later release of its own, taken
after the start report has been silent on the installations the team runs.
