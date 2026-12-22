# Sealed secret columns

Stored secrets are sealed in the Prisma client, below every gateway
(RANCH-79, K3). Why it is built this way: `ADR.md`. What an operator does:
`docs/operations/sealed-secrets.md`.

| File | What it holds |
|---|---|
| `secretColumns.ts` | The table: which columns are sealed, which are left and why |
| `secretEnvelope.ts` | The sealed form and its binding to a place |
| `secretsKey.ts` | Reading `RANCH_SECRETS_KEY`, and what is refused as a key |
| `secretColumns.extension.ts` | The client extension, and the stand-in `PrismaService` answers with |
| `../../startChecks/sealedState.service.ts` | The check and the pass of a start, and the way back |

## Adding a column that holds a secret

Add it to `SECRET_COLUMNS`. `secretColumns.census.spec.ts` reads every
`.prisma` file and fails on a column whose name says secret, key or token
and that is filed nowhere. A column the code looks rows up by gets a
`hashColumn` and is looked up by `secretValueHash(value)`: a sealed value is
different in every row and cannot be searched. Nothing else changes: the
start pass seals what is already stored.

## What does not pass through the extension

- Raw SQL (`$queryRaw`, `$executeRaw`, `psql`) sees and writes the stored
  form. No raw query in `api/src` touches a listed table.
- `where`, `orderBy`, `cursor` and aggregates compare the stored form.
- A bare `new PrismaClient()` is not the sealed client. Scripts build
  `new PrismaService()`; only the start pass and `scripts/unsealSecrets.ts`
  use a bare client, on purpose.

## What was proved on a real database, and how

The specs here run without a database: the extension is followed by a
second one that records what would reach the engine and answers with canned
rows. That does not show what the client itself does around an extension,
so the built code (`bun run build`, the form the image runs) was run once
under Bun 1.4.3 against an in-process Postgres (PGlite 0.3 with
`pglite-prisma-adapter` 0.6.1, the schema from
`prisma migrate diff --from-empty`, foreign keys dropped), Prisma 6.19.3.
The run is not part of the suite: PGlite is not a dependency of this
repository. 68 checks, all passing after the fix named below:

- **The service is still the service.** A class that extends `PrismaClient`
  and answers from its constructor with `withSecretColumns(this, …)` keeps
  its lifecycle hooks, its model delegates, `$transaction` in both forms and
  raw queries. It is not `instanceof` its class, and neither is a plain
  subclass of `PrismaClient` (its constructor already answers with a proxy);
  nothing in the code asks.
- **Every write is sealed**: `create`, `createMany`, `update`, `updateMany`,
  `upsert`, a batch `$transaction([…])`, an interactive transaction (the
  `writeBy` of the setting gateway), and a nested `create` through a
  relation (`agent.create({ data: { peers: { create } } })`).
- **Every read is opened**: through the setting and peer gateways, inside an
  interactive transaction at `RepeatableRead`, through `include`, and in the
  row a write answers with. A narrowed `select` without the column carries
  no secret and opens nothing.
- **The fluent form of a relation was not opened, and now is.**
  `agent.findUnique(…).peers()` reaches the extension as a query of `Agent`
  whose answer is already the peers: the client takes the relation out of
  the row below the extension. The extension follows the path of the call
  (`__internalParams.dataPath`, not in the public type) to the model the
  rows belong to. The case is in `secretColumns.extension.spec.ts`; it fails
  if a Prisma upgrade drops that field.
- **Raw SQL sees the stored form**, as said above.
- **Nothing is sealed twice**: a value read and written back opens to the
  plain value; text that only looks sealed is sealed as that text and reads
  back as given.
- **A lookup by a peer credential** finds its row by the hash, with and
  without a key, and before and after the pass.
- **With no key** the same writes leave every column byte for byte as
  given, plus the hash.
- **The start pass** on that plain database: no key starts and reports per
  column; with a key, interrupted after three rows, it leaves the record of
  a pass under way, and then refuses another key and no key with nothing
  written; run again with the key it finishes; a second run changes
  nothing; another key and no key are refused on the sealed database; a
  value written plain past the client is read as it is and sealed by the
  next start.
- **The way back**: the dry run counts, another key is refused, `--write`
  leaves every value as it was before sealing, and a start without a key
  goes on.
- **Text that only looks sealed**, in a database never sealed: the start
  goes on with one report line, the client reads it as the text it is, and
  a key set later seals it as that text.
