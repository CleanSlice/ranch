import {
  SealedStateRefusal,
  SealedStateService,
  errorKind,
  type ISealedStore,
} from '#/setup/startChecks/sealedState.service';
import {
  SECRETS_KEY_SETTING,
  SecretsKeyRefusal,
} from '#/setup/prisma/secretColumns/secretsKey';

export interface IUnsealArgs {
  /** False is a dry run: count, change nothing. */
  write: boolean;
}

/** `--write` or nothing. Anything else is refused: this script rewrites secrets. */
export function parseUnsealArgs(argv: readonly string[]): IUnsealArgs {
  let write = false;
  for (const arg of argv) {
    if (arg === '--write') write = true;
    else throw new Error(`unknown flag ${arg}`);
  }
  return { write };
}

/**
 * The decrypt run, without the process around it: reads the arguments,
 * opens the stored secrets through `SealedStateService.unseal`, and says
 * what it did in counts per column. Never a value, never the key. Returns
 * the exit code.
 */
export async function runUnseal(
  argv: readonly string[],
  env: Record<string, string | undefined>,
  store: ISealedStore,
  print: (line: string) => void,
): Promise<number> {
  let args: IUnsealArgs;
  try {
    args = parseUnsealArgs(argv);
  } catch (err) {
    print(
      `unsealSecrets: ${(err as Error).message}. The only flag is --write.`,
    );
    return 1;
  }

  try {
    const result = await new SealedStateService(store, env).unseal(args);
    if (result.opened === 0) {
      print(
        args.write
          ? 'No sealed value in this database: nothing to open. The sealed-state marker, if there was one, is removed.'
          : 'No sealed value in this database: nothing to open.',
      );
    } else {
      for (const [name, n] of Object.entries(result.columns)) {
        print(`${name}: ${n}`);
      }
      print(
        args.write
          ? `${result.opened} sealed value${result.opened === 1 ? '' : 's'} opened and stored as before sealing.`
          : `${result.opened} sealed value${result.opened === 1 ? '' : 's'} would be opened. Nothing was changed: run again with --write, with the API stopped.`,
      );
    }
    if (args.write) {
      print(
        `Now remove ${SECRETS_KEY_SETTING} from the settings of the API before it starts: with the key still set, the next start seals everything again.`,
      );
    }
    return 0;
  } catch (err) {
    if (err instanceof SealedStateRefusal || err instanceof SecretsKeyRefusal) {
      print(`unsealSecrets: ${err.message}`);
    } else {
      // The text of a database error can quote what the query carried.
      print(
        `unsealSecrets: the database could not be read or written (${errorKind(err)}). Run it again: a run that stopped part-way is finished by the next one, with ${SECRETS_KEY_SETTING} set to the same key.`,
      );
    }
    return 1;
  }
}
