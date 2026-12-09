# Contract: `bun run route:check`

Fails when an internal address in `app` can lose the language.

## Scope

Files: `app/slices/**/*.vue` and `app/slices/**/*.ts`, excluding generated SDK
code (`setup/api/data/repositories/api/**`), tests (`*.test.ts`, `*.spec.ts`)
and server code (`**/server/**`, which answers addresses rather than linking to
them).

## Rules

| Rule | Finding |
| --- | --- |
| R1 | `navigateTo(<literal starting with '/'>)` or `navigateTo({ path: <literal starting with '/'> })` not wrapped in a locale helper |
| R2 | `router.push(…)` / `router.replace(…)` with the same kind of literal |
| R3 | `<NuxtLink to="/…">` or `:to="'/…'"` in a template (use `<NuxtLinkLocale>`) |
| R4 | `href="/…"` on an `<a>` in a template, except files served from `public/` (paths with a file extension) and fragment-only links |
| allowlist | an allowlist entry that no longer matches anything |

A literal is the address itself as a string or template literal whose first
character is `/`. A value computed elsewhere (`locationOf(…)`, `target`) is not
judged: the helpers that build it are covered by their own tests.

## Allowlist

`scripts/route-check.allow.json`: `[{ "file", "match", "reason" }]`. Every entry
carries a reason. No inline ignore comments.

## Output and exit code

One line per finding: `<rule> <file>:<line> <text>`; exit 1 when any finding,
0 otherwise. No network, no API key; runs in `ci.yaml` and `build-images.yaml`
next to `locale:check`, and has its own `scripts/route-check.test.ts` run by
`test:scripts`.
