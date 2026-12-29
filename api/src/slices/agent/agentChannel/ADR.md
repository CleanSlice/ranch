# A provider's token is checked before it is saved, by a call to an address fixed in code (ADR)

**Date:** 2026-12-29
**Ticket:** RANCH-126
**Status:** accepted

## Problem

A messenger bot's token was saved as it was typed. Nothing asked the provider
whether the token was one it accepts, and the agent's runtime does not fail
its start on a bad one, so a mistyped token was stored and shown as
connected. The person found out when the bot stayed silent.

The route and the assistant's tool each called the storage themselves. A rule
added to one was missing from the other, which is how the tool came to accept
what the route did not.

## Decision

- **A new token is asked of its provider before anything is stored.** For
  Telegram: `getMe`, then `getWebhookInfo`, whose non-empty address means the
  bot is tied to another service. A refusal changes nothing in storage. An
  empty token keeps the stored one and calls nobody.
- **The provider's address is fixed in code** (`https://api.telegram.org`),
  called with plain `fetch`, redirects refused, cut off at 10 s. No setting,
  request or stored value names the host. The check does not go through
  `setup/outsideAddress`: that helper is for an address a person typed or a
  document named, and this one is neither.
- **One service does it, for every path that saves a token.**
  `ChannelCheckService` asks; `ChannelConnectService` is what the route and
  the tool both call. The caps on how often Ranch asks live in the check
  service for the same reason: a guard on the route would leave the tool
  uncapped.
- **A refusal is an answer, with a code and a status below 500.**
  `CHANNEL_TOKEN_SHAPE` and `CHANNEL_TOKEN_REFUSED` 400, `CHANNEL_BOT_IN_USE`
  409, `CHANNEL_CHECK_UNREACHABLE` 424, `RATE_LIMITED` 429. "Telegram could
  not be asked" is not a failure of the API: an installation with no way out
  to Telegram would otherwise report every attempt to error tracking.
- **The token stays out of everything but the call.** Telegram carries it in
  the address path, so the caught error of a failed call is never rethrown,
  logged or passed on as a cause; one word of reason is logged. The
  provider's own words are shown last, quoted, short and scrubbed.
- **What the provider says is what is kept.** The bot's name is the username
  from that answer, not a field somebody types.
- **A stand-in is for a developer's machine only.** `CHANNEL_CHECK_TELEGRAM_API`
  replaces the host in a run from source, and only with a loopback address;
  a released build ignores it. The start report names the variable in both
  cases, never its value. There is no switch that skips the check.

The same holds for the next messenger: its token is checked by a call to that
provider's address, written in code, before it is saved.

## Consequences

Connecting a bot needs a way out to the provider from the API. Where there is
none, a save answers `CHANNEL_CHECK_UNREACHABLE` and stores nothing; the
address cannot be pointed elsewhere to get around it. A token that the
provider revokes later is found by the state read
(`GET /agents/:id/channels/state`), which asks again and writes nothing.

Tokens stored before this are not checked again at a save that leaves the
token field empty, and are not rewritten.

## Not decided here

Applying a saved token to a running agent without a restart, and who an
agent's bot answers: each has its own task and, where it outlives its pull
request, its own record.
