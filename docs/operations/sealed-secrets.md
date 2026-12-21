# Sealed secrets in the database (RANCH-79)

The API can keep its stored secrets sealed: the provider keys, tool-server
credentials, integration tokens, settings, pair credentials and
notification destinations it stores are then unreadable to whoever reads
the database, a backup of it, or a query log. It is off until an operator
sets a key. Why it is built this way:
`api/src/slices/setup/prisma/secretColumns/ADR.md`.

## The key

`RANCH_SECRETS_KEY` is 32 random bytes in base64:

```bash
openssl rand -base64 32
```

**Keep a copy where the database backup is not.** A backup of the database
and the key in one place protects nothing, and a lost key is every stored
secret lost: each would have to be entered again. A database restored from
a backup, or copied to another installation, needs the key it was sealed
with (`postgres-restore.md`).

## What a start does

| `RANCH_SECRETS_KEY` | Database | A start |
|---|---|---|
| not set | never sealed | Starts as before. The start report names each kind of secret that is stored readable (`stored_secret_not_sealed`), by column and count |
| set | never sealed | Seals every stored secret, records that it did, then starts. The log says how many values were sealed |
| not set | sealed | **Refuses**: "The stored secrets of this database are sealed, and RANCH_SECRETS_KEY is not set. …" |
| set, another key | sealed | **Refuses**, before anything is written: "RANCH_SECRETS_KEY is not the key this database was sealed with. Nothing was read or written. …" |
| set, the key | sealed | Starts. Seals a value an older pod left readable; names a value that does not open in its row (`stored_secret_does_not_open`) |
| set, not 32 bytes in base64 | any | **Refuses**, before the database is read |
| set, a value printed in the repository | any | A released build **refuses**; a run from source starts with a warning |

A refusal is one line that names the setting and never a value. The same
rules hold for a released build and a run from source, except the last row.

"Sealed" is a record in the table `SealedState`, and nothing else: the row
`stored-secrets`, written after the last value is sealed, or the row
`stored-secrets-pass`, written before the first one and removed at the end,
so a pass that was interrupted is still known. The next start with the
same key finishes it. A stored value that merely looks sealed, in an
installation that never sealed anything, stops nothing: it is one report
line (`stored_secret_looks_sealed`).

Without a key, a value that begins with `enc:v` is not accepted where a
secret is saved (the answer is 400): those are the characters a sealed
value begins with.

## Upgrading with no key

Nothing to do. The migration adds one table and one column. The API starts
as before, reads and writes every secret as before, and the start report
gains the lines above.

## Turning sealing on

Sealing rewrites every stored secret once, at a start. Do it in a quiet
hour.

1. **Back up the database.**
2. **One API pod, replaced, never rolled.** An older pod that serves beside
   the new one would send sealed values to providers as if they were the
   secrets. The recipes in this repository use `strategy: Recreate` and one
   replica; check what the cluster runs:

   ```bash
   kubectl -n platform get deploy ranch-api \
     -o jsonpath='{.spec.replicas} {.spec.strategy.type}{"\n"}'   # 1 Recreate
   ```

   If it says `RollingUpdate`, apply the deployment manifest of your recipe
   first.
3. **Put the key in the cluster**, through a file, so that it is never an
   argument or a line of output, and keep a copy of it outside the cluster:

   ```bash
   key="$(mktemp)"; openssl rand -base64 32 | tr -d '\r\n' > "$key"
   kubectl -n platform create secret generic ranch-secrets-key \
     --from-file=RANCH_SECRETS_KEY="$key"
   # copy the content of "$key" into the place you keep such things, then:
   rm -f "$key"
   ```

   With Terraform: `TF_VAR_secrets_key` and `terraform apply` instead.
4. **Make sure the API refers to it.** The manifests carry an optional
   reference to `ranch-secrets-key`; a cluster that was set up before has to
   be given it once (`kubectl apply -f` the API deployment of your recipe).
5. **Restart the API**: `kubectl -n platform rollout restart deploy/ranch-api`.
6. **Check.** The log of the new pod says "Stored secrets are sealed: N
   values sealed at this start", and the start report no longer holds
   `stored_secret_not_sealed`. Agents and tool servers work with nothing
   entered again.

`make k8s-secrets` gives a **new** installation a key, and leaves one that
already runs as it is.

## Going back

The image before RANCH-79 cannot read a sealed database. **Open the
secrets before you start an older image**, and before you take the key
away.

1. Stop the API: `kubectl -n platform scale deploy/ranch-api --replicas=0`.
2. Run the script in a pod of the same image, with the database address
   and the key. For the `k8s/deploy` recipe:

   ```bash
   IMAGE="$(kubectl -n platform get deploy ranch-api \
     -o jsonpath='{.spec.template.spec.containers[0].image}')"
   unseal() {
     kubectl -n platform run ranch-unseal --rm -i --restart=Never \
       --image="$IMAGE" --overrides='{"spec":{"imagePullSecrets":[{"name":"ghcr"}],"containers":[{"name":"ranch-unseal","image":"'"$IMAGE"'","command":["bun","dist/scripts/unsealSecrets.js"'"$1"'],"env":[{"name":"DATABASE_URL","valueFrom":{"secretKeyRef":{"name":"ranch-external-db","key":"uri"}}},{"name":"RANCH_SECRETS_KEY","valueFrom":{"secretKeyRef":{"name":"ranch-secrets-key","key":"RANCH_SECRETS_KEY"}}}]}]}}'
   }
   unseal ''             # counts per column, changes nothing
   unseal ',"--write"'   # opens and stores
   ```

   For `k8s/platform` the database address is the key `DATABASE_URL` of the
   secret `ranch-api-env`.

   It prints a count per column and never a value. Without the key, with
   another key, or while any sealed value does not open, it refuses and has
   written nothing. If it stops part-way, run it again with the same key.
3. Take the key away: `kubectl -n platform delete secret ranch-secrets-key`
   (the reference on the deployment is optional and may stay). With the key
   still set, the next start seals everything again.
4. Start the API, on this image or an older one:
   `kubectl -n platform scale deploy/ranch-api --replicas=1`.

## Rotating the key

There is one key at a time. Rotating is going back and turning on again,
with the API stopped throughout:

1. Steps 1 and 2 of "Going back", with the old key.
2. Replace the secret with a new key (step 3 of "Turning sealing on", after
   `kubectl -n platform delete secret ranch-secrets-key`), and keep a copy.
3. Start the API. That start seals everything under the new key.

Between steps 1 and 3 the secrets are readable in the database; an
interrupted rotation is finished by doing the remaining steps.

## What is not sealed

- A share link's token: the link is shown to its owner and looked up on
  every visit.
- A template stored before credentials were refused in manifests and
  repository addresses may still hold one. It is named at every start
  (`template_stored_credential`) until the template is installed again.
- Passwords, API keys of the product and sessions are stored as hashes and
  were never readable.
- What an agent was handed (its workflow and its own secret store) is
  outside the database.

## Reading the database by hand

`psql` and raw SQL see the sealed form. A value written by hand as plain
text into a sealed database is read as it is and sealed at the next start.
A sealed value copied by hand into another row does not open there: enter
the value again in the console.

While a value does not open (`stored_secret_does_not_open` in the start
report), every read of its row fails, and for a setting that is every read
of the settings. Enter the value again, or remove the row, before anything
else; a follow-up will make one such row fail alone.

Scripts under `api/src/scripts` go through the same client as the API and
need `RANCH_SECRETS_KEY` in their environment on a sealed database; run in
the API pod they have it. They do not run the start check: without the key
they read the sealed form as if it were the value.
