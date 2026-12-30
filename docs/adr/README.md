# Decision records

A decision record (ADR) says what was decided, why, and what was turned down.
It is written once, when the decision is made, and is not kept up to date like
a guide: when a decision is replaced, a new record says so and the old one
gets the status `replaced by …`.

A rule tells you what to do; it lives in `CLAUDE.md`, where every coding agent
reads it. A record tells you why the rule is there. Write the rule first.

## Where a record goes

- **A decision about one slice** goes into that slice, as `ADR.md` beside its
  code: `app/slices/seo/ADR.md` is the first one. Whoever changes the slice
  finds it there.
- **A decision about the whole repository** goes here, one file per decision.

| Record | Decision |
|---|---|
| [open-core-licence.md](open-core-licence.md) | The core is Apache-2.0, `ee/` is reserved for paid features |
| [no-real-names.md](no-real-names.md) | No client, partner or real agent name in the repository, only abstractions |
| [upgrade-start-rules.md](upgrade-start-rules.md) | A released build refuses to start only on what is already unsafe; the rest is reported |
| [outside-addresses.md](outside-addresses.md) | One rule, in one helper, for every address the API calls on someone's word |
| [one-tool-server.md](one-tool-server.md) | Ranch has one tool server of its own; who is calling decides the tools, never which server |
| [runtime-capabilities.md](runtime-capabilities.md) | An agent's runtime names what it can do when it connects, and a console offers a feature only where the name is |

## Shape

Follow `app/slices/seo/ADR.md`: a title that states the decision, then date,
ticket and status, then **Problem**, **Decision**, **Consequences** and, where
it helps, **Not decided here**. A page or so. No real client or partner name,
like everywhere else in this repository.
