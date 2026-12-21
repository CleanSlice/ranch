import { Prisma, PrismaClient } from '@prisma/client';
import { resolveSecretsKey } from '../prisma/secretColumns/secretsKey';
import {
  SealedStateService,
  type ISealedMarker,
  type ISealedRow,
  type ISealedStateOutcome,
  type ISealedStore,
} from './sealedState.service';

/** The one row of `SealedState`. */
export const SEALED_STATE_ID = 'stored-secrets';

type Row = Record<string, unknown>;

interface IDelegate {
  findMany(args: { where?: Row; select: Row }): Promise<Row[]>;
  updateMany(args: { where: Row; data: Row }): Promise<{ count: number }>;
}

/** The columns that identify a row of a model: its id, single or compound. */
function keyColumns(model: string): string[] {
  const found = Prisma.dmmf.datamodel.models.find((m) => m.name === model);
  if (!found) throw new Error(`sealedState: no model ${model} in the schema.`);
  if (found.primaryKey) return [...found.primaryKey.fields];
  const id = found.fields.find((f) => f.isId);
  if (!id) throw new Error(`sealedState: model ${model} has no id.`);
  return [id.name];
}

const delegateName = (model: string) =>
  `${model.charAt(0).toLowerCase()}${model.slice(1)}`;

/**
 * The stored form of the listed columns, read and written past the sealing
 * client (RANCH-79, K3). It takes a BARE `PrismaClient`: through
 * `PrismaService` every value would come back opened and go in sealed, and
 * the pass could not tell what the database holds.
 */
export class PrismaSealedStore implements ISealedStore {
  constructor(private readonly client: PrismaClient) {}

  private delegate(client: unknown, model: string): IDelegate {
    return (client as Record<string, IDelegate>)[delegateName(model)];
  }

  async rows(model: string, columns: readonly string[]): Promise<ISealedRow[]> {
    const keys = keyColumns(model);
    const select = Object.fromEntries(
      [...keys, ...columns].map((column) => [column, true]),
    );
    const rows = await this.delegate(this.client, model).findMany({ select });
    return rows.map((values) => ({
      key: Object.fromEntries(keys.map((k) => [k, values[k]])),
      values,
    }));
  }

  /**
   * One row, in one transaction at REPEATABLE READ: the row is read again,
   * compared here, and written only if it still holds what the pass read.
   * The comparison is made in this process and not in the `WHERE`, so a
   * plain secret is never a parameter of a statement that only seals it.
   * A row somebody else writes in between fails the transaction in
   * Postgres, which is answered as "changed".
   */
  async write(
    model: string,
    key: Row,
    unchanged: Row,
    data: Row,
  ): Promise<boolean> {
    const select = Object.fromEntries(
      [...Object.keys(key), ...Object.keys(unchanged)].map((c) => [c, true]),
    );
    try {
      return await this.client.$transaction(
        async (tx) => {
          const table = this.delegate(tx, model);
          const [now] = await table.findMany({ where: key, select });
          if (!now) return false;
          for (const [column, value] of Object.entries(unchanged)) {
            if (now[column] !== value) return false;
          }
          const { count } = await table.updateMany({ where: key, data });
          return count === 1;
        },
        { isolationLevel: 'RepeatableRead' },
      );
    } catch (err) {
      // P2034: the transaction met a write of somebody else.
      if ((err as { code?: string }).code === 'P2034') return false;
      throw err;
    }
  }

  async readMarker(): Promise<ISealedMarker | null> {
    return this.client.sealedState.findUnique({
      where: { id: SEALED_STATE_ID },
      select: { sealedAt: true, keyVersion: true, keyCheck: true },
    });
  }

  async writeMarker(marker: ISealedMarker): Promise<void> {
    await this.client.sealedState.upsert({
      where: { id: SEALED_STATE_ID },
      create: { id: SEALED_STATE_ID, ...marker },
      update: marker,
    });
  }

  async clearMarker(): Promise<void> {
    await this.client.sealedState.deleteMany({
      where: { id: SEALED_STATE_ID },
    });
  }
}

/**
 * The sealed-state check of a start, on a database client of its own that
 * is closed before the application is built. With no `DATABASE_URL` there
 * is no database to ask (swagger generation, an image build), and only the
 * key itself is looked at.
 */
export async function sealedStateAtStart(env: {
  DATABASE_URL?: string | undefined;
  RANCH_SECRETS_KEY?: string | undefined;
  RANCH_VERSION?: string | undefined;
}): Promise<ISealedStateOutcome> {
  if (!env.DATABASE_URL?.trim()) {
    const { warnings } = resolveSecretsKey(env);
    return { sealed: false, lines: [], warnings, notes: [] };
  }
  const client = new PrismaClient();
  try {
    return await new SealedStateService(
      new PrismaSealedStore(client),
      env,
    ).atStart();
  } finally {
    await client.$disconnect().catch(() => undefined);
  }
}
