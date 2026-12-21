import {
  secretBinding,
  secretColumnName,
  secretColumnsByModel,
  secretValueHash,
  type ISecretColumn,
} from '../prisma/secretColumns/secretColumns';
import {
  isSealed,
  open,
  opens,
  seal,
  type ISecretsKey,
} from '../prisma/secretColumns/secretEnvelope';
import {
  SECRETS_KEY_SETTING,
  resolveSecretsKey,
} from '../prisma/secretColumns/secretsKey';

/**
 * Whether the stored secrets of this installation are sealed, checked and
 * brought in order before anything else runs (RANCH-79, K3).
 *
 * | `RANCH_SECRETS_KEY`     | database     | what a start does                          |
 * |-------------------------|--------------|--------------------------------------------|
 * | absent                  | never sealed | starts; reports what is stored readable    |
 * | present                 | never sealed | seals every listed column, records it      |
 * | absent                  | sealed       | refuses, names the setting                 |
 * | present, another key    | sealed       | refuses, before anything is written        |
 * | present, the key        | sealed       | starts; seals what an older pod left plain |
 *
 * The same in a run from source and in a released build. What differs
 * between the two is the key itself (`resolveSecretsKey`): a value printed
 * in the repository is taken by a run from source and refused by a
 * released build, and a value that is not a key is refused by both.
 *
 * "Sealed" is a record the pass wrote, and nothing else: the marker row
 * (`SealedState`), written after the last value by the first pass that
 * finished, or the row of a pass under way, written before the first value
 * is sealed and removed after the marker, so that an interrupted pass is
 * known for one. What a stored value looks like never decides it: whoever
 * can save a secret can save text of the sealed form, and that must not
 * stop the next start of an installation that never sealed anything. There
 * it is a stored value like any other, and one report line.
 *
 * The pass reads and writes past the sealing client, on the stored form,
 * through `ISealedStore`. It reads everything and decides before it writes
 * anything, so a wrong key is recognised with the database untouched. Each
 * row is one write, made only if the row still holds what was read; the
 * marker is the last write. Run again after an interruption it finds the
 * rows already sealed, opens each for its own row to be sure of the key,
 * and goes on with the rest: that reading of a stored value in the row it
 * belongs to is the one place where a value is taken for "sealed already".
 *
 * It assumes one API process. Every recipe replaces the pod on a restart
 * (`Recreate`, one replica), because an older pod beside this one would
 * hand sealed values to providers as if they were the secrets.
 */

/** A row as the pass sees it: what identifies it, and the columns it asked for. */
export interface ISealedRow {
  key: Record<string, unknown>;
  values: Record<string, unknown>;
}

export interface ISealedMarker {
  sealedAt: Date;
  keyVersion: number;
  keyCheck: string;
}

/** The database below the sealing client. */
export interface ISealedStore {
  /** Every row of a model, with these columns as they are stored. */
  rows(model: string, columns: readonly string[]): Promise<ISealedRow[]>;
  /**
   * Writes `data` into one row, if the row still holds `unchanged`. False
   * when it does not: somebody wrote the row since it was read.
   */
  write(
    model: string,
    key: Record<string, unknown>,
    unchanged: Record<string, unknown>,
    data: Record<string, unknown>,
  ): Promise<boolean>;
  readMarker(): Promise<ISealedMarker | null>;
  writeMarker(marker: ISealedMarker): Promise<void>;
  clearMarker(): Promise<void>;
  /** The record of a pass under way: the same shape, another row. */
  readPass(): Promise<ISealedMarker | null>;
  writePass(pass: ISealedMarker): Promise<void>;
  clearPass(): Promise<void>;
}

/** Thrown when a start, or a decrypt run, must not go on. One line, no value. */
export class SealedStateRefusal extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SealedStateRefusal';
  }
}

export type SealedStateKindTypes =
  | 'stored_secret_not_sealed'
  | 'stored_secret_looks_sealed'
  | 'stored_secret_does_not_open';

export interface ISealedStateOutcome {
  /** Whether the database is sealed when this start goes on. */
  sealed: boolean;
  /** For the start report: a kind and a name, never a value. */
  lines: { kind: SealedStateKindTypes; name: string }[];
  /** For the log. */
  warnings: string[];
  /** For the log, when the pass changed something. */
  notes: string[];
}

export interface IUnsealResult {
  /** Sealed values found, all of which the key opens. */
  opened: number;
  /** Per `Model.column`. */
  columns: Record<string, number>;
  /** False for a dry run. */
  written: boolean;
}

const DOC = 'docs/operations/sealed-secrets.md';

/**
 * What an error of the database may say in a log line: its kind and its
 * code, never its message. A client error can quote the arguments of the
 * query it failed on, and here those are stored secrets.
 */
export function errorKind(err: unknown): string {
  const name = err instanceof Error ? err.name : 'Error';
  const code = (err as { code?: unknown } | null)?.code;
  return typeof code === 'string' ? `${name} ${code}` : name;
}

/** A constant the marker keeps sealed: opening it proves the key. */
const KEY_CHECK_PLAIN = 'ranch stored secrets are sealed';
const KEY_CHECK_PLACE = 'SealedState.keyCheck';

interface IFound {
  entry: ISecretColumn;
  row: ISealedRow;
  /** The stored value: a string, sealed or plain. */
  stored: string;
  /** Whether it has the sealed form. Only a record says it IS sealed. */
  sealed: boolean;
  /** For a sealed value: whether the key opens it in this row. */
  opens: boolean;
}

interface IScan {
  model: string;
  rows: { row: ISealedRow; found: IFound[] }[];
}

const count = (n: number) => `${n} stored`;

export class SealedStateService {
  constructor(
    private readonly store: ISealedStore,
    private readonly env: {
      RANCH_SECRETS_KEY?: string | undefined;
      RANCH_VERSION?: string | undefined;
    },
  ) {}

  /**
   * The check and the pass of a start. Throws `SecretsKeyRefusal` or
   * `SealedStateRefusal` when the start must not go on.
   */
  async atStart(): Promise<ISealedStateOutcome> {
    // Before the database is read: a value that is not a key, or a printed
    // one in a released build, stops here.
    const { key, warnings } = resolveSecretsKey(this.env);
    if (!key) return this.withoutKey();

    const marker = await this.store.readMarker();
    const pass = await this.store.readPass();
    if (marker && !opens(marker.keyCheck, key, KEY_CHECK_PLACE)) {
      throw new SealedStateRefusal(
        `${SECRETS_KEY_SETTING} is not the key this database was sealed with. Nothing was read or written. Set the key of this database and start again; a database copied from another installation needs that installation's key (${DOC}).`,
      );
    }
    if (!marker && pass && !opens(pass.keyCheck, key, KEY_CHECK_PLACE)) {
      throw new SealedStateRefusal(
        `This database holds values sealed by a pass that did not finish, and ${SECRETS_KEY_SETTING} is not the key that pass used. Nothing was read or written. Set that key and start again (${DOC}).`,
      );
    }

    const scans = await this.scan(key);
    // No record: nothing here was ever sealed, and text of the sealed form
    // is text. Unless this key opens it in its row, which only a value of
    // this installation does.
    const fresh = !marker && !pass;
    const isPlain = (f: IFound) => !f.sealed || (fresh && !f.opens);
    const unopened = this.tally(scans, (f) => !isPlain(f) && !f.opens);
    const record = (): ISealedMarker => ({
      sealedAt: new Date(),
      keyVersion: key.version,
      keyCheck: seal(KEY_CHECK_PLAIN, key, KEY_CHECK_PLACE),
    });
    // Before the first value: from here on only this key starts it.
    if (fresh) await this.store.writePass(record());

    const outcome: ISealedStateOutcome = {
      sealed: true,
      lines: [],
      warnings: [...warnings],
      notes: [],
    };
    let sealedNow = 0;
    let skipped = 0;
    for (const scan of scans) {
      for (const { row, found } of scan.rows) {
        const unchanged: Record<string, unknown> = {};
        const data: Record<string, unknown> = {};
        for (const item of found) {
          const { entry } = item;
          if (isPlain(item)) {
            // Plain: seal it for this row.
            const binding = secretBinding(entry, row.values);
            if (!binding) continue;
            unchanged[entry.column] = item.stored;
            data[entry.column] = seal(item.stored, key, binding);
            sealedNow += 1;
          }
          const hash = this.missingHash(item, row, key, isPlain(item));
          if (hash) {
            unchanged[entry.column] = item.stored;
            Object.assign(data, hash);
          }
        }
        if (Object.keys(data).length === 0) continue;
        if (!(await this.store.write(scan.model, row.key, unchanged, data))) {
          skipped += 1;
        }
      }
    }

    if (!marker) {
      // After the last value: until this row exists, nothing says the
      // work is done, and a start that was cut short does it again.
      await this.store.writeMarker(record());
      outcome.notes.push(
        `Stored secrets are sealed: ${sealedNow} value${sealedNow === 1 ? '' : 's'} sealed at this start. Keep ${SECRETS_KEY_SETTING} where the database backup is not: without it they cannot be read (${DOC}).`,
      );
    } else if (sealedNow > 0) {
      outcome.notes.push(
        `${sealedNow} stored secret${sealedNow === 1 ? ' was' : 's were'} found unsealed in a sealed database and sealed at this start.`,
      );
    }
    if (fresh || pass) await this.store.clearPass();
    if (skipped > 0) {
      outcome.warnings.push(
        `${skipped} row${skipped === 1 ? '' : 's'} changed while the stored secrets were being sealed and ${skipped === 1 ? 'was' : 'were'} left as written; the next start seals ${skipped === 1 ? 'it' : 'them'}. Only one API process may run against a sealed database.`,
      );
    }
    for (const [name, n] of unopened.byColumn) {
      outcome.lines.push({
        kind: 'stored_secret_does_not_open',
        name: `${name}: ${count(n)}`,
      });
    }
    return outcome;
  }

  /**
   * No key. Nothing here may stop an installation that never sealed
   * anything: if its tables cannot be read, the start goes on with a
   * warning. The record of sealing is read first and on its own: a sealed
   * database must not start without its key because a later read failed,
   * and only a database without the table has certainly never been sealed.
   */
  private async withoutKey(): Promise<ISealedStateOutcome> {
    const outcome: ISealedStateOutcome = {
      sealed: false,
      lines: [],
      warnings: [],
      notes: [],
    };
    let marker: ISealedMarker | null;
    let pass: ISealedMarker | null;
    let scans: IScan[];
    const unchecked = (err: unknown) =>
      `Whether stored secrets are sealed could not be checked at start (${errorKind(err)}).`;
    try {
      marker = await this.store.readMarker();
      pass = await this.store.readPass();
    } catch (err) {
      // P2021: the table is not in this database, so nothing sealed it.
      if ((err as { code?: unknown } | null)?.code !== 'P2021') {
        throw new SealedStateRefusal(
          `Whether the stored secrets of this database are sealed could not be read at start (${errorKind(err)}), and ${SECRETS_KEY_SETTING} is not set. Nothing was read or written. Start again (${DOC}).`,
        );
      }
      outcome.warnings.push(unchecked(err));
      return outcome;
    }

    if (marker) {
      throw new SealedStateRefusal(
        `The stored secrets of this database are sealed, and ${SECRETS_KEY_SETTING} is not set. Set it to the key this database was sealed with and start again: without it nothing stored as a secret can be read. Going back to an unsealed database needs that key too (${DOC}).`,
      );
    }
    if (pass) {
      throw new SealedStateRefusal(
        `A pass that seals the stored secrets of this database started and did not finish, and ${SECRETS_KEY_SETTING} is not set. Set it to the key that pass used and start again (${DOC}).`,
      );
    }
    try {
      scans = await this.scan(null);
    } catch (err) {
      outcome.warnings.push(unchecked(err));
      return outcome;
    }

    // No record: nothing here is sealed, whatever a value looks like.
    // The hash a lookup needs is filled with or without a key.
    try {
      for (const scan of scans) {
        for (const { row, found } of scan.rows) {
          const unchanged: Record<string, unknown> = {};
          const data: Record<string, unknown> = {};
          for (const item of found) {
            const hash = this.missingHash(item, row, null, true);
            if (!hash) continue;
            unchanged[item.entry.column] = item.stored;
            Object.assign(data, hash);
          }
          if (Object.keys(data).length === 0) continue;
          await this.store.write(scan.model, row.key, unchanged, data);
        }
      }
    } catch (err) {
      outcome.warnings.push(
        `The lookup hashes of stored credentials could not be filled at start, and the plain lookup goes on serving (${errorKind(err)}).`,
      );
    }

    for (const [name, n] of this.tally(scans, () => true).byColumn) {
      outcome.lines.push({
        kind: 'stored_secret_not_sealed',
        name: `${name}: ${count(n)}`,
      });
    }
    for (const [name, n] of this.tally(scans, (f) => f.sealed).byColumn) {
      outcome.lines.push({
        kind: 'stored_secret_looks_sealed',
        name: `${name}: ${count(n)}`,
      });
    }
    return outcome;
  }

  /**
   * The way back: every sealed value opened and stored as it was before
   * sealing, the marker removed last. With `write: false` it only counts.
   * Throws `SealedStateRefusal` without the key, with another key, or while
   * any value does not open, and has then written nothing.
   */
  async unseal(options: { write: boolean }): Promise<IUnsealResult> {
    const { key } = resolveSecretsKey(this.env);
    if (!key) {
      throw new SealedStateRefusal(
        `${SECRETS_KEY_SETTING} is not set: opening the stored secrets needs the key they were sealed with.`,
      );
    }
    const marker =
      (await this.store.readMarker()) ?? (await this.store.readPass());
    // No record: this database was never sealed, and there is nothing to open.
    if (!marker) return { opened: 0, columns: {}, written: false };
    if (!opens(marker.keyCheck, key, KEY_CHECK_PLACE)) {
      throw new SealedStateRefusal(
        `${SECRETS_KEY_SETTING} is not the key this database was sealed with. Nothing was written.`,
      );
    }
    const scans = await this.scan(key);
    const unopened = this.tally(scans, (f) => f.sealed && !f.opens);
    if (unopened.total > 0) {
      const where = [...unopened.byColumn]
        .map(([name, n]) => `${name}: ${n}`)
        .join(', ');
      throw new SealedStateRefusal(
        `Some sealed values do not open with the key in ${SECRETS_KEY_SETTING}, in the rows they are in (${where}). Nothing was written. If this is not the key of the database, set the right one; if a value was changed or moved by hand, enter it again in the console first.`,
      );
    }

    const openable = this.tally(scans, (f) => f.sealed);
    const result: IUnsealResult = {
      opened: openable.total,
      columns: Object.fromEntries(openable.byColumn),
      written: false,
    };
    if (!options.write) return result;

    for (const scan of scans) {
      for (const { row, found } of scan.rows) {
        const unchanged: Record<string, unknown> = {};
        const data: Record<string, unknown> = {};
        for (const item of found) {
          if (!item.sealed) continue;
          const binding = secretBinding(item.entry, row.values);
          if (!binding) continue;
          unchanged[item.entry.column] = item.stored;
          data[item.entry.column] = open(item.stored, key, binding);
        }
        if (Object.keys(data).length === 0) continue;
        if (!(await this.store.write(scan.model, row.key, unchanged, data))) {
          throw new SealedStateRefusal(
            `A row of ${scan.model} changed while the stored secrets were being opened: something else is writing this database. Stop the API and run again.`,
          );
        }
      }
    }
    // Last: while a record is there, nothing starts on a half-opened
    // database without the key.
    await this.store.clearPass();
    await this.store.clearMarker();
    result.written = true;
    return result;
  }

  // ── Reading ──────────────────────────────────────────────────

  /** Every stored value of every listed column, read once per model. */
  private async scan(key: ISecretsKey | null): Promise<IScan[]> {
    const scans: IScan[] = [];
    for (const [model, entries] of secretColumnsByModel()) {
      const columns = [
        ...new Set(
          entries.flatMap((e) => [
            e.column,
            ...(e.row ?? []),
            ...(e.hashColumn ? [e.hashColumn] : []),
          ]),
        ),
      ];
      const rows = await this.store.rows(model, columns);
      scans.push({
        model,
        rows: rows.map((row) => ({
          row,
          found: entries.flatMap((entry): IFound[] => {
            const stored = row.values[entry.column];
            if (typeof stored !== 'string') return [];
            const sealed = isSealed(stored);
            const binding = secretBinding(entry, row.values);
            return [
              {
                entry,
                row,
                stored,
                sealed,
                opens:
                  sealed &&
                  key !== null &&
                  binding !== null &&
                  opens(stored, key, binding),
              },
            ];
          }),
        })),
      });
    }
    return scans;
  }

  private tally(
    scans: IScan[],
    counts: (found: IFound) => boolean,
  ): { total: number; byColumn: Map<string, number> } {
    const byColumn = new Map<string, number>();
    let total = 0;
    for (const scan of scans) {
      for (const { found } of scan.rows) {
        for (const item of found) {
          if (!counts(item)) continue;
          const name = secretColumnName(item.entry);
          byColumn.set(name, (byColumn.get(name) ?? 0) + 1);
          total += 1;
        }
      }
    }
    return { total, byColumn };
  }

  /**
   * The hash column of a value that has none yet: the digest of the plain
   * value. Null when there is nothing to fill, and for a sealed value that
   * cannot be opened.
   */
  private missingHash(
    item: IFound,
    row: ISealedRow,
    key: ISecretsKey | null,
    plain: boolean,
  ): Record<string, unknown> | null {
    const { entry } = item;
    if (!entry.hashColumn) return null;
    const held = row.values[entry.hashColumn];
    if (held !== null && held !== undefined) return null;
    if (plain) {
      return { [entry.hashColumn]: secretValueHash(item.stored) };
    }
    const binding = secretBinding(entry, row.values);
    if (!key || !binding || !item.opens) return null;
    return {
      [entry.hashColumn]: secretValueHash(open(item.stored, key, binding)),
    };
  }
}
