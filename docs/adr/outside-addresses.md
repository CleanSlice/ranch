# One rule for every address the API calls on someone's word (ADR)

**Date:** 2026-12-21
**Ticket:** RANCH-79 (audit RANCH-43)
**Status:** accepted, on `main` since v0.3.183

## Problem

The API calls addresses that a person typed or a fetched document named: a
tool server, a peer agent's card, a sign-in document, a sitemap, a template
repository. Three checks existed, each in its own slice, none complete: one
followed redirects, one accepted an address inside the cluster, one was
switched off by an environment variable. An Admin could make the API read
from the installation's own network.

## Decision

- **One helper, in `api/src/slices/setup/outsideAddress/`.** https only, no
  credentials in the address, every resolved answer public, a failed lookup
  refuses, redirects are never followed by the client and are checked again
  where following is wanted. A new outbound call to an address from outside
  goes through it; a slice does not write its own check.
- **The only exception is the Owner's internal host list.** It names hosts,
  with a port when only that port is meant. Only the Owner writes it, and it
  is seeded at first start from the API's own environment and built-in rows,
  never from a setting an Admin can write.
- **The rule binds the API's own calls and what is saved from now on.** Rows
  stored before it are not rewritten and are still handed to agents' pods;
  the start report lists the ones that no longer pass.
- **A run from source may call the developer's machine over plain HTTP; a
  released build may not.** The variable that allowed private peers is gone.

## Consequences

A tool server or a peer inside the installation's network works only after the
Owner names its host. The agent's runtime makes its own calls to tool servers
and is outside this rule: it is bound by what the API hands it. Installation
service settings (the search and workflow services on cluster names) are the
operator's and are outside it too. For operators: `docs/guides/deploy.md`.

## Not decided here

Whether rows stored before the rule are ever refused at hand-over.
