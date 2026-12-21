# Stored secrets are sealed in the database client, with a key the operator opts into

- **Date:** 2026-12-21
- **Ticket:** RANCH-79 (finding K3)
- **Status:** accepted

## Problem

Provider keys, tool-server credentials, integration tokens and pair
credentials were stored as readable text. Whoever read the database, a
backup of it or a query log read all of them. The installation that is live
has no key to seal them with, and must go on starting through an upgrade
that nobody attends.

## Decision

**The key is opt-in.** `RANCH_SECRETS_KEY` is 32 random bytes in base64.
Without it the API starts and stores secrets as before, and the start
report names which kinds are stored readable. With it, the first start
seals every listed column. From then on that database does not start
without that key.

**One place seals and opens.** A query extension of the Prisma client,
driven by one table (`SECRET_COLUMNS`), seals on every write and opens on
every read. Gateways, mappers and services are unchanged and cannot forget.
A census spec fails on a secret-looking column that is filed nowhere.

**The sealed form** is `enc:v<key version>:<base64url(nonce | ciphertext |
tag)>`, AES-256-GCM. The additional data binds a value to its place: always
the model and the column, and the row where the table names what
identifies one before the write and does not change it afterwards
(`Setting` and `AssistantSettingPin` by group and name, `McpOauthState` by
state, `AgentEventDestination` by id). A value moved to another place does
not open.

**What a caller gives is never trusted to be sealed.** With a key it is
sealed again, whatever it looks like. Without a key, text that begins with
the sealed prefix is refused (400).

**Only a record says a database is sealed**: the marker row the pass writes
after the last value, or the row it writes before the first one and
removes after the marker. What a stored value looks like never decides it.
Whoever can save a secret can save text of the sealed form, and that must
not stop the next start of an installation that never sealed anything.

**A lookup by a secret goes through a hash column** (`AgentPeer.tokenHash`,
SHA-256), written with or without a key and filled at start for rows that
have none. The old lookup stays as a fallback for a row without a hash.

**The way back is a script** (`scripts/unsealSecrets.ts`), dry run by
default, run with the API stopped. Rotating a key is that script with the
old key, then a start with the new one.

## Consequences

- A lost key is every stored secret lost. The key is kept where the
  database backup is not.
- Only one API process may run against a sealed database, and an older
  image must never serve beside a newer one: it would hand sealed values to
  providers as if they were the secrets. Every recipe uses `Recreate` with
  one replica.
- A sealed column cannot be searched, sorted or read with raw SQL.
- Not bound to their row: `LlmCredential.apiKey`, `McpServer.authValue`,
  `AgentPeer.token` and `AgentPeer.outboundToken`. Their id is made by the
  database on create, so it is not known when the value is sealed, and a
  tool server can be renamed. Somebody who can already write the database
  directly can move one of these between two rows of the same column. No
  route shows them the opened value.
- Every `Setting.value` is sealed, not only the secret ones: which settings
  are secret is decided above the client, and a table of names here would
  drift from it.
- The extension reads one field outside Prisma's public type
  (`__internalParams.dataPath`) to open the fluent form of a relation. A
  spec case fails if an upgrade drops it.

## Turned down

- **Sealing in the mappers.** Every gateway and every future one would have
  to remember; a write through a relation and a script would pass it by.
  It stays the fallback if a Prisma upgrade breaks the extension.
- **A mandatory key.** The live installation would not start after the
  upgrade.
- **Taking a stored value in the sealed form as proof the database is
  sealed.** It let anybody who can save a secret stop the next start.
- **Re-encrypting in place on rotation.** Two keys in one database for the
  length of a pass, for something done rarely and with the API stopped
  anyway.

## Not decided here

- `AgentShareLink.token` is looked up by value and shown to its owner on
  every read: left readable, by design of the share link.
- `Template.manifestJson` and `Template.sourceUrl` may still hold a
  credential from before credentials were refused there. That is reported
  at every start (`template_stored_credential`) until the template is
  installed again; sealing whole manifests is not done here.
- Secrets handed to an agent (the workflow manifest, the agent's own
  store) are outside the database and outside this decision.
