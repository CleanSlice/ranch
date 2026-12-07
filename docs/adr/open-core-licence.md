# The core is Apache-2.0, and `ee/` is reserved for paid features (ADR)

**Date:** 2026-12-07
**Ticket:** RANCH-19
**Status:** accepted, on `main` since 2026-12-07

## Problem

The repository was public and its README said the code was proprietary: no
permission to use, copy, modify or install it. It was public only because npm
does not verify build provenance for a package built from a private repository.

The product's whole invitation is "run it on your own infrastructure". A
launch on developer channels with that licence would have been about the
licence. The lists and communities the launch relies on take open-source
projects only, and nobody contributes to code they may not change.

## Decision

Ranch is open core.

- The core, which is everything outside `ee/` and `cli/`, is under the Apache
  License 2.0. `LICENSE` at the root is the licence text unchanged; `NOTICE`
  names CleanSlice as the copyright holder.
- `cli/` stays MIT, as it was published.
- `ee/` is reserved for paid features under a commercial licence. It is empty.
  The core builds, starts and passes its tests with `ee/` removed, and nothing
  outside `ee/` imports from it.

Turned down:

- **AGPL-3.0 for the core.** It protects against someone else's hosted
  service built on this code, and a part of the companies Ranch is for do not
  take AGPL software at all. Reach was worth more than that protection.
- **A source-available licence** (FSL, a sustainable-use licence). It allows
  self-hosting, and it is not open source: it closes the main lists and
  invites the "not really open" argument on every channel.
- **Staying proprietary.** The launch has no channel left.

## Consequences

- The grant cannot be taken back. Every version on `main` from the merge of
  RANCH-19 is under Apache-2.0 for good; a later change of licence applies to
  later versions only.
- Anyone may run, change and redistribute the core, a hosted service included.
  What CleanSlice sells has to be in `ee/` or outside the code.
- The Apache licence grants no trademark rights: the name Ranch and its logos
  are not licensed with the code.
- A dependency under a licence that Apache-2.0 cannot carry (GPL, AGPL, SSPL,
  a source-available licence) is not added to the core without a decision of
  its own. The dependencies were scanned when the licence was applied and none
  was found.
- Moving code between the core and `ee/` is a decision by CleanSlice, made in
  a pull request of its own. Code released under Apache-2.0 stays available
  under it in the versions that carried it.

## Not decided here

- Which features are paid. `ee/` holds none yet.
- The text of the commercial licence. `ee/LICENSE` is a plain reservation of
  rights, enough for an empty folder; a lawyer's text replaces it before paid
  code lands there.
- A contributor agreement. Contributions come under the licence of the file
  they change until something else is decided.
