import { BadRequestException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  SECRET_COLUMNS,
  secretBinding,
  secretColumnName,
  secretValueHash,
  type ISecretColumn,
} from './secretColumns';
import {
  SEALED_PREFIX,
  SealedValueRefusal,
  isSealed,
  open,
  seal,
  type ISecretsKey,
} from './secretEnvelope';

/**
 * The one place a stored secret is sealed and opened (RANCH-79, K3): a
 * query extension of the Prisma client, driven by `SECRET_COLUMNS`.
 *
 * On the way in, every value given to a listed column is sealed: in
 * `create`, `update`, `upsert`, `createMany`, `updateMany`, and in the same
 * writes made through a relation from another model, at any depth. On the
 * way out, every listed column found in an answer is opened: in the rows of
 * a read, in the row a write answers with, and in rows reached through
 * `include` or `select`, at any depth. A column that was not selected is not
 * in the answer and is not touched. The caller's own objects are never
 * changed.
 *
 * What arrives is always sealed, whatever it looks like. Text that already
 * has the sealed form is text like any other: it is sealed again and reads
 * back as the text that was given. Nothing a caller hands in is trusted to
 * be "sealed already", so a sealed value read out of the database by hand
 * cannot be planted in another row through a form. "Not twice" is a rule of
 * the start pass alone, which holds the stored value of the very row it
 * writes back.
 *
 * A sealed value belongs to its place: the model and the column, and the
 * row where the table names what identifies one (`ISecretColumn.row`). For
 * such a column a write must say which row it is for, in its data or in its
 * `where`, and a read must read the naming columns with the value. A write
 * or a read that does not is refused here, before the database is asked.
 *
 * It sits below every gateway, so a transaction client, a seeder and a
 * script that builds `PrismaService` by hand all pass through it, and the
 * code above it reads and writes plain values exactly as before.
 *
 * What it cannot do, by construction: `where`, `orderBy`, `cursor` and raw
 * SQL see the stored form. A sealed column is different in every row, so it
 * cannot be searched; a lookup by the secret itself goes through the hash
 * column of its entry, which this extension writes together with the value,
 * whether or not a key is set. Aggregates over a listed column
 * (`_min`, `_max`, `groupBy`) answer the stored form too; nothing asks one.
 *
 * With no key the installation is not sealed, and the extension changes one
 * thing only: the hash column. Values go in and come out byte for byte. One
 * refusal keeps that state plain to read: text that begins with the sealed
 * prefix is not stored (400), so nothing saved from now on can be mistaken
 * for a sealed value. Nothing is refused on a read: whether a database is
 * sealed is decided at start by a record the sealing pass wrote
 * (`startChecks/sealedState.service.ts`), never by what a value looks like,
 * so a process without a key only runs where nothing is sealed, and text of
 * that form saved earlier is a value like any other.
 */
export interface ISecretColumnsOptions {
  /** Null: no key is set. */
  key: ISecretsKey | null;
  /** The table; `SECRET_COLUMNS` unless a test says otherwise. */
  columns?: readonly ISecretColumn[];
}

interface IRelation {
  model: string;
  isList: boolean;
}

interface IModelPlan {
  /** Listed columns of this model, by column name. */
  sealed: Map<string, ISecretColumn>;
  /**
   * Relation fields of this model that lead, directly or further on, to a
   * model with a listed column: field name → the model on the other side.
   */
  relations: Map<string, IRelation>;
  /** Every field name of the model, to tell a wrapped update from a plain one. */
  fields: Set<string>;
  /** Every column that names a row of this model for a listed column. */
  naming: Set<string>;
}

type Plan = Map<string, IModelPlan>;

function buildPlan(columns: readonly ISecretColumn[]): Plan {
  const models = Prisma.dmmf.datamodel.models;
  const byName = new Map(models.map((m) => [m.name, m]));

  for (const entry of columns) {
    const model = byName.get(entry.model);
    const field = model?.fields.find((f) => f.name === entry.column);
    if (!field || field.kind !== 'scalar' || field.type !== 'String') {
      throw new Error(
        `secretColumns: ${secretColumnName(entry)} is not a text column of the schema.`,
      );
    }
    if (entry.hashColumn) {
      const hash = model?.fields.find((f) => f.name === entry.hashColumn);
      if (!hash || hash.type !== 'String' || hash.isRequired) {
        throw new Error(
          `secretColumns: ${entry.model}.${entry.hashColumn} is not a nullable text column of the schema.`,
        );
      }
    }
    for (const name of entry.row ?? []) {
      const naming = model?.fields.find((f) => f.name === name);
      if (!naming || naming.type !== 'String' || !naming.isRequired) {
        throw new Error(
          `secretColumns: ${entry.model}.${name} cannot name a row: it is not a required text column of the schema.`,
        );
      }
    }
  }

  // Which models reach a listed column through their relations: start from
  // the models that hold one and walk the relations backwards until
  // nothing is added.
  const reaches = new Set(columns.map((c) => c.model));
  let grew = true;
  while (grew) {
    grew = false;
    for (const model of models) {
      if (reaches.has(model.name)) continue;
      if (
        model.fields.some((f) => f.kind === 'object' && reaches.has(f.type))
      ) {
        reaches.add(model.name);
        grew = true;
      }
    }
  }

  const plan: Plan = new Map();
  for (const model of models) {
    if (!reaches.has(model.name)) continue;
    const own = columns.filter((c) => c.model === model.name);
    plan.set(model.name, {
      sealed: new Map(own.map((c) => [c.column, c])),
      relations: new Map(
        model.fields
          .filter((f) => f.kind === 'object' && reaches.has(f.type))
          .map((f) => [f.name, { model: f.type, isList: f.isList }]),
      ),
      fields: new Set(model.fields.map((f) => f.name)),
      naming: new Set(own.flatMap((c) => c.row ?? [])),
    });
  }
  return plan;
}

type Row = Record<string, unknown>;

const isRow = (value: unknown): value is Row =>
  typeof value === 'object' &&
  value !== null &&
  !Array.isArray(value) &&
  !(value instanceof Date) &&
  !Buffer.isBuffer(value);

const each = (value: unknown): unknown[] =>
  Array.isArray(value) ? value : value === undefined ? [] : [value];

/** Applies `fn` to one item or to every item of a list, keeping the shape. */
function mapShape(value: unknown, fn: (item: Row) => Row): unknown {
  if (Array.isArray(value)) {
    return value.map((item): unknown => (isRow(item) ? fn(item) : item));
  }
  return isRow(value) ? fn(value) : value;
}

/** The text a write gives a column: a string, or the `{ set }` of an update. */
function writtenText(value: unknown): string | null {
  if (typeof value === 'string') return value;
  if (isRow(value) && typeof value.set === 'string') return value.set;
  return null;
}

/**
 * What a `where` says a column equals: the column itself, or the column
 * inside a compound unique (`group_name: { group, name }`).
 */
function whereText(where: unknown, field: string): string | null {
  if (!isRow(where)) return null;
  const direct = where[field];
  if (typeof direct === 'string') return direct;
  if (isRow(direct) && typeof direct.equals === 'string') return direct.equals;
  for (const inner of Object.values(where)) {
    if (isRow(inner) && typeof inner[field] === 'string') return inner[field];
  }
  return null;
}

class SecretColumns {
  private readonly plan: Plan;

  constructor(
    private readonly key: ISecretsKey | null,
    columns: readonly ISecretColumn[],
  ) {
    this.plan = buildPlan(columns);
  }

  // ── On the way in ────────────────────────────────────────────

  /** The arguments of an operation with every listed column sealed. */
  argsIn(model: string, operation: string, args: unknown): unknown {
    const plan = this.plan.get(model);
    if (!plan || !isRow(args)) return args;
    switch (operation) {
      case 'create':
        return 'data' in args
          ? { ...args, data: this.dataIn(model, args.data, null, false) }
          : args;
      case 'update':
      case 'updateMany':
      case 'updateManyAndReturn':
        return 'data' in args
          ? { ...args, data: this.dataIn(model, args.data, args.where, true) }
          : args;
      case 'createMany':
      case 'createManyAndReturn':
        return 'data' in args
          ? {
              ...args,
              data: mapShape(args.data, (row) =>
                this.rowIn(model, row, null, false),
              ),
            }
          : args;
      case 'upsert':
        return {
          ...args,
          ...('create' in args && {
            create: this.dataIn(model, args.create, null, false),
          }),
          ...('update' in args && {
            update: this.dataIn(model, args.update, args.where, true),
          }),
        };
      default:
        return args;
    }
  }

  private dataIn(
    model: string,
    data: unknown,
    where: unknown,
    isUpdate: boolean,
  ): unknown {
    return isRow(data) ? this.rowIn(model, data, where, isUpdate) : data;
  }

  /**
   * One `data` object of `model`: a copy with its listed columns sealed.
   * `where` is what the write says of the row it changes, when it says so.
   */
  private rowIn(
    model: string,
    data: Row,
    where: unknown,
    isUpdate: boolean,
  ): Row {
    const plan = this.plan.get(model);
    if (!plan) return data;
    // Always a copy: the caller keeps the object it gave.
    const out: Row = { ...data };

    // What names the row this write is for: what the data sets, else what
    // the `where` says. The data wins, because after the write it is true.
    const named: Row = {};
    for (const field of plan.naming) {
      named[field] = writtenText(data[field]) ?? whereText(where, field);
    }

    for (const [name, column] of plan.sealed) {
      if (name in data) {
        const written = this.valueIn(column, data[name], named);
        out[name] = written.value;
        if (column.hashColumn && written.hash !== undefined) {
          out[column.hashColumn] = written.hash;
        }
      } else if (this.key && isUpdate && column.row) {
        // A new name for the row and the old sealed value left in it: the
        // value would no longer open.
        const renamed = column.row.filter((field) => field in data);
        if (renamed.length > 0) {
          throw new SealedValueRefusal(
            `${secretColumnName(column)} is sealed to its row, and this write changes what names the row (${renamed.join(', ')}) without writing the value again. Nothing was written.`,
          );
        }
      }
    }

    for (const [name, relation] of plan.relations) {
      const nested = data[name];
      if (isRow(nested)) out[name] = this.relationIn(relation, nested);
    }
    return out;
  }

  /**
   * One value on its way into a listed column. `hash` is what its hash
   * column gets: a digest, null when the column is cleared, undefined when
   * the write does not say what the value is.
   */
  private valueIn(
    column: ISecretColumn,
    value: unknown,
    named: Row,
  ): { value: unknown; hash?: string | null } {
    if (value === null) return { value, hash: null };
    if (typeof value === 'string') {
      const name = secretColumnName(column);
      if (!this.key) {
        if (value.startsWith(SEALED_PREFIX)) {
          throw new BadRequestException(
            `A value cannot begin with "${SEALED_PREFIX}": stored values that begin so are sealed values (${name}). Change the first characters of the value.`,
          );
        }
        return { value, hash: secretValueHash(value) };
      }
      const binding = secretBinding(column, named);
      if (!binding) {
        throw new SealedValueRefusal(
          `${name} is sealed to its row, and this write does not say which row it is for: it must name the row by ${(column.row ?? []).join(' and ')}, in its data or in its where. Nothing was written.`,
        );
      }
      return {
        value: seal(value, this.key, binding),
        hash: secretValueHash(value),
      };
    }
    // The `{ set: … }` form of an update.
    if (isRow(value) && 'set' in value) {
      const inner = this.valueIn(column, value.set, named);
      return { value: { ...value, set: inner.value }, hash: inner.hash };
    }
    return { value };
  }

  /** The nested writes of one relation field. */
  private relationIn(relation: IRelation, ops: Row): Row {
    const model = relation.model;
    const created = (data: Row) => this.rowIn(model, data, null, false);
    const out: Row = { ...ops };

    if ('create' in ops) out.create = mapShape(ops.create, created);
    if ('createMany' in ops && isRow(ops.createMany)) {
      out.createMany = {
        ...ops.createMany,
        data: mapShape(ops.createMany.data, created),
      };
    }
    if ('connectOrCreate' in ops) {
      out.connectOrCreate = mapShape(ops.connectOrCreate, (item) =>
        'create' in item
          ? { ...item, create: this.dataIn(model, item.create, null, false) }
          : item,
      );
    }
    if ('update' in ops) {
      out.update = mapShape(ops.update, (item) =>
        this.isWrappedUpdate(relation, item)
          ? { ...item, data: this.dataIn(model, item.data, item.where, true) }
          : this.rowIn(model, item, null, true),
      );
    }
    if ('updateMany' in ops) {
      out.updateMany = mapShape(ops.updateMany, (item) =>
        'data' in item
          ? { ...item, data: this.dataIn(model, item.data, item.where, true) }
          : item,
      );
    }
    if ('upsert' in ops) {
      out.upsert = mapShape(ops.upsert, (item) => ({
        ...item,
        ...('create' in item && {
          create: this.dataIn(model, item.create, null, false),
        }),
        ...('update' in item && {
          update: this.dataIn(model, item.update, item.where, true),
        }),
      }));
    }
    return out;
  }

  /**
   * A nested `update` is `{ where, data }` for a list relation, and for a
   * single one either that or the data itself. It is the wrapped form when
   * it holds `data` and nothing but `where` beside it, unless the model has
   * a column of its own called `data`.
   */
  private isWrappedUpdate(relation: IRelation, item: Row): boolean {
    if (relation.isList) return 'data' in item;
    if (this.plan.get(relation.model)?.fields.has('data')) return false;
    return (
      'data' in item &&
      Object.keys(item).every((k) => k === 'data' || k === 'where')
    );
  }

  // ── On the way out ───────────────────────────────────────────

  /** Opens every listed column found in an answer, in place. */
  resultOut(
    model: string,
    operation: string,
    result: unknown,
    fluent: readonly string[] = [],
  ): unknown {
    if (!ANSWERS_ROWS.has(operation)) return result;
    // `agent.findUnique(…).peers()`: the answer is already the rows of the
    // relation, taken out of the row below this extension. The path is
    // `['select', 'peers', …]`; follow its relation names to the model.
    let holder = model;
    for (let i = 1; i < fluent.length; i += 2) {
      const relation = this.plan.get(holder)?.relations.get(fluent[i]);
      // Not a relation that reaches a listed column: nothing to open.
      if (!relation) return result;
      holder = relation.model;
    }
    for (const row of each(result)) this.rowOut(holder, row);
    return result;
  }

  private rowOut(model: string, row: unknown): void {
    const plan = this.plan.get(model);
    if (!plan || !isRow(row)) return;
    for (const [name, column] of plan.sealed) {
      const value = row[name];
      // Without a key nothing is opened: the start check lets such a
      // process run only on a database that was never sealed, where text
      // of the sealed form is a stored value like any other.
      if (!this.key || !isSealed(value)) continue;
      const columnName = secretColumnName(column);
      const binding = secretBinding(column, row);
      if (!binding) {
        throw new SealedValueRefusal(
          `${columnName} is sealed to its row and was read without what names the row: read ${(column.row ?? []).join(' and ')} together with it.`,
        );
      }
      row[name] = open(value, this.key, binding);
    }
    for (const [name, relation] of plan.relations) {
      for (const related of each(row[name])) {
        this.rowOut(relation.model, related);
      }
    }
  }
}

/** The operations whose answer is a row or rows of the model. */
const ANSWERS_ROWS = new Set([
  'findUnique',
  'findUniqueOrThrow',
  'findFirst',
  'findFirstOrThrow',
  'findMany',
  'create',
  'createManyAndReturn',
  'update',
  'updateManyAndReturn',
  'upsert',
  'delete',
]);

/**
 * The extension. `prisma.$extends(secretColumnsExtension({ key }))`; in the
 * API that is done once, where `PrismaService` is built.
 */
export function secretColumnsExtension(options: ISecretColumnsOptions) {
  const columns = new SecretColumns(
    options.key,
    options.columns ?? SECRET_COLUMNS,
  );
  return Prisma.defineExtension({
    name: 'secretColumns',
    query: {
      $allModels: {
        async $allOperations(params) {
          const { model, operation, args, query } = params;
          const answer: unknown = await query(
            columns.argsIn(model, operation, args) as typeof args,
          );
          // Not in the public type. Pinned by the fluent case of the spec:
          // if a Prisma upgrade drops it, that case fails.
          const fluent = (
            params as { __internalParams?: { dataPath?: string[] } }
          ).__internalParams?.dataPath;
          return columns.resultOut(model, operation, answer, fluent);
        },
      },
    },
  });
}

/**
 * The client a service class answers with from its constructor, so that it
 * is the sealed client and still the class Nest injects.
 *
 * `$extends` does not change a client: it returns another one, which is
 * not an instance of the service class and has none of its methods. The
 * stand-in returned here gives the methods the class declares itself (its
 * lifecycle hooks, on `declared`) from the service object, and everything
 * else (models, `$transaction`, raw queries, `$connect`) from the extended
 * client. A hook that calls `this.$connect()` therefore reaches the
 * extended client too. The type stays the class, because a query extension
 * changes no type.
 */
export function withSecretColumns<T extends object>(
  service: T & { $extends: (extension: never) => unknown },
  declared: object,
  options: ISecretColumnsOptions,
): T {
  const extended = service.$extends(
    secretColumnsExtension(options) as never,
  ) as object;
  return new Proxy(service, {
    get: (target, property, receiver): unknown =>
      Object.prototype.hasOwnProperty.call(declared, property)
        ? Reflect.get(target, property, receiver)
        : Reflect.get(extended, property),
  });
}
