# No real client, partner or agent name in the repository, only abstractions (ADR)

**Date:** 2026-12-07
**Ticket:** RANCH-34, RANCH-36
**Status:** accepted, on `main` since 2026-12-07

## Problem

The repository is public, and since RANCH-19 it is licensed for
redistribution. Over months of work it had come to name a customer, a partner
and other clients in 84 files: in comments that explained why a line exists,
in test data copied from a real knowledge base, in notification examples, in
specs. With the names came their domains, their repositories, the names of
their installations and the names of their products.

None of it was working code. It got there the natural way: the bug was found
at a client, so the comment and the test said whose it was.

A client's name in a public, redistributable tree tells the world who the
client is, which an agreement may forbid, and it can never be fully taken out
again: forks and mirrors keep what they copied.

## Decision

A real name does not go into the repository as text. What goes in is an
abstraction that keeps what the reader needs and drops who it was.

| What it is | What is written |
|---|---|
| A client or a partner, in prose | A numbered placeholder: `Client-1`, `Partner-1` |
| Their domain or address | A host under `example.com` |
| Their repository or installation | The placeholder: `partner-1/client-1-gitops`, `client-1-prod` |
| Their product names, codes and document names in test data | Made-up ones of the same shape: letters where there were letters, digits where there were digits, the same separators |
| The name of a real agent, template or knowledge base | A plain made-up one that says what it does: `Docs Helper`, `Bakery` |
| A person | A role, or a name from the examples already in the tests |

This covers code, comments, tests and fixtures, docs, specs, commit messages
and pull requests: everything that is pushed.

The shape is kept on purpose. A test that reads a product code out of a file
name has to run on the forms real names take, so the made-up name keeps the
form and loses the brand.

The mapping from each placeholder to the real name is kept by the team outside
the repository, where the team's delivery rules are. A new client gets the
next free number there first.

Turned down:

- **An automatic check in CI.** It would need the list of names it forbids,
  and that list, hashed or not, is the publication this decision prevents.
  The rule is held by the people and agents who write and review.
- **Rewriting git history.** Commits before RANCH-34 keep the old text. A
  rewrite breaks every clone and fork and does not reach the copies already
  made.
- **Neutral words with no numbering** for clients. A numbered placeholder can
  be looked up by the team; "a customer" cannot.

## Consequences

- A comment says "on Client-1's base a short query returned nothing", and
  someone on the team who needs to know which base looks the number up. An
  outside reader loses nothing they could have used.
- Real data never becomes a fixture as it is. It is converted first.
- A contributor from outside has no mapping and needs none: they invent names.
- Tracker tasks, the team's knowledge base and private notes are not public
  and use real names freely.
