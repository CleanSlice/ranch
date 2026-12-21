# Data Model: Close the confirmed findings of the security audit

Only what changes. Field names are the working names of research; the implementing pull request may adjust them and says so.

## New

### Sealed state (K3)

One row that says whether stored secrets are sealed and with which key version.

| Field | Meaning |
|---|---|
| `sealedAt` | when the first sealing pass finished; empty means never sealed |
| `keyVersion` | version of the key the values are sealed with |
| `keyCheck` | a small sealed constant: opening it proves the key at start is the right one |

Rules: empty row and no key → start, warn the Owner. Empty row and a key → seal every column of the table below, then write the row. Row present → the key must open `keyCheck`, or the start is refused with the setting named.

### Share visitor (A39)

Separates what proves a visitor from the name of their conversation.

| Field | Meaning |
|---|---|
| `linkId` | the share link the visitor came through |
| `proofHash` | one-way hash of the proof the browser holds |
| `conversationName` | the visible name, unchanged for conversations that exist |
| `createdAt`, `lastSeenAt` | |
| `legacy` | true for a row made when a visitor from before the change presented the old id |

Rules: a request is the visitor's when its proof hashes to the row. The visible name alone is never proof. A legacy id is accepted once, to issue a proof, until 30 days after the release.

## Changed

### Stored secret columns (K3)

One table in code lists them; the client extension seals on write and opens on read; a census spec fails when a secret-bearing column is missing from the table.

| Model | Column |
|---|---|
| model credential | key |
| tool server | credential value; saved sign-in tokens |
| setting | value, for settings marked secret |
| agent peer | token (plus the new `tokenHash`) |
| agent event channel | bot token and signing secrets |
| integration | saved sign-in |

Value format: a fixed prefix that no legacy value can start with, the key version, a nonce, the ciphertext with its tag. A value without the prefix is a legacy value: read as is, sealed at the next pass. The pass is safe to run twice.

Not sealed: API key and session token hashes (already one-way), a share link's token (shown in the console on purpose), secrets in an agent's workspace storage (read by the runtime directly).

### Agent peer (K3)

- `tokenHash`: one-way hash for the equality lookup that the sealed `token` can no longer serve. Backfilled by the start pass.

### Source (A37)

- `sharedPoolHandle`, nullable: the document's handle in the shared pool while a base still answers from it. Cannot be backfilled.

### Account (K2)

- `password`: same column, new format. A value starting with `$2` is the earlier form; it is verified as before and replaced at the next successful sign-in.

### Template (A18, A25)

- `id`: one segment (letters, digits, `-`, `_`, `.`; not starting with a dot; 64 at most). Enforced on input and where a storage key is built.
- stored manifest: rewritten once at start without any credential literal.

### Settings (A16, A20, K6, K7)

- Owner-only, each with a reason: self-registration; the workflow service address; the API's public address; the search service address; the storage endpoint, bucket, prefix and region; the namespace; the secret provider.
- New, Owner-only: the internal host list (host, optional port). Seeded at first start from the environment and from built-in tool server rows.
- Removed: the setting that switched certificate checking off.

## Unchanged, new rules

- **Session**: `revokeAllForUser(userId, exceptSessionId?)`; ended ids are held in process for the life of an access token.
- **Agent**: standing is read from `isAdmin` on the current row at every tool call. Promotion sets the flag only together with an accepted fingerprint of what the agent is built from.
- **API key**: issuing is refused to an account with access lists; the administrator scopes to anybody but the Owner. Existing rows are untouched.
- **Access lists**: an account "has lists on record" when any allow or deny row exists for it; such an account never sees deleted agents in statistics.
- **Attachment**: served only for a UUID id whose object carries the upload's metadata.
- **File-change proposal**: its outcome is sent to the `channel` already recorded on it.

## State transitions

```text
Stored secrets:   plain ──(start with a key)──▶ sealed ──(decrypt script, key present)──▶ plain
                  sealed ──(start without the key or with another)──▶ refused

Assistant:        agent ──(Owner reads what it is built from, confirms its fingerprint)──▶ assistant
                  assistant ──(demote / replace / delete)──▶ agent | none   (next call already sees it)

Share visitor:    legacy id ──(first return within 30 days)──▶ proof issued ──▶ proof only
                  legacy id ──(after 30 days)──▶ not accepted

Hub key (A8):     key alone ──(step A)──▶ key or own token, token preferred, key-only warned
                  ──(runtime release)──▶ every runtime sends its token
                  ──(step B)──▶ own token required

Source deletion:  present ──(index confirms)──▶ gone
                  present ──(index does not confirm)──▶ present, operator told ──(Owner forces)──▶ gone
```
