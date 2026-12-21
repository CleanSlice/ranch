/**
 * Opens every sealed secret column and stores it as it was before sealing
 * (RANCH-79, K3). The way back from `RANCH_SECRETS_KEY`, and the first half
 * of a key rotation.
 *
 * RUNBOOK (docs/operations/sealed-secrets.md has it step by step):
 *   1. Stop the API: scale the deployment to 0. A running API writes sealed
 *      values while this opens them.
 *   2. In a one-off pod of the same image, with DATABASE_URL and
 *      RANCH_SECRETS_KEY (the key the database was sealed with):
 *        bun dist/scripts/unsealSecrets.js           # counts, changes nothing
 *        bun dist/scripts/unsealSecrets.js --write   # opens and stores
 *   3. Going back: take RANCH_SECRETS_KEY out of the API's settings, start.
 *      Rotating: put the new key in its place, start; that start seals
 *      everything under the new key.
 *
 * The dry run is the DEFAULT. It prints a count per column, never a value.
 * Without the key, with another key, or while any sealed value does not
 * open, it refuses and has written nothing. The marker that says "sealed"
 * is removed last, so a run that stopped part-way leaves a database no API
 * starts on without the key, and running it again finishes the work.
 *
 * It reads and writes on a bare PrismaClient, below the sealing client, and
 * does not boot the Nest AppModule.
 */
import { PrismaClient } from '@prisma/client';
import { PrismaSealedStore } from '#/setup/startChecks/sealedState.store';
import { runUnseal } from './unsealSecrets/run';

async function main(): Promise<number> {
  const client = new PrismaClient();
  try {
    return await runUnseal(
      process.argv.slice(2),
      process.env,
      new PrismaSealedStore(client),
      (line) => console.log(line),
    );
  } finally {
    await client.$disconnect().catch(() => undefined);
  }
}

void main().then((code) => process.exit(code));
