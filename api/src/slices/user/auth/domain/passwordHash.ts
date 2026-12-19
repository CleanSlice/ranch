import * as argon2 from '@node-rs/argon2';
import * as bcrypt from 'bcrypt';

/**
 * How a password is stored (RANCH-79). The one file that knows: every place
 * that sets a password calls `hashPassword`, and sign-in calls
 * `verifyPassword` (`passwordHash.scan.spec.ts` holds that).
 *
 * New hashes are argon2id. It costs memory as well as time, which is what a
 * password hash is for: whoever reads the table has to pay that memory for
 * every guess, on hardware that is cheap in time and dear in memory. bcrypt,
 * which stored passwords until now, costs time only.
 *
 * Accounts created before this change keep their bcrypt hash until their
 * owner next signs in. `verifyPassword` checks such a hash with bcrypt, as it
 * always was, and `passwordNeedsRehash` then says it should be stored again:
 * a hash can only be remade from the password, and the server holds that for
 * the length of one sign-in and never otherwise. So there is no migration and
 * nobody is asked to do anything. bcrypt stays a dependency for those checks
 * and makes no new hash.
 *
 * One thing follows for operators: an image older than this change cannot
 * check an argon2id hash, so after a rollback past it the accounts that have
 * signed in meanwhile cannot sign in until the newer image is back.
 * `docs/operations/password-storage.md` says it to them.
 */

/**
 * The cost of one hash. These are the smallest parameters OWASP's password
 * storage guidance accepts for argon2id (19 MiB of memory, 2 passes, 1 lane),
 * taken as they are because the API is one process inside a memory limit:
 * each sign-in in flight holds 19 MiB for a few tens of milliseconds, on a
 * worker thread, not on the event loop. Raise them here and nowhere else;
 * `passwordNeedsRehash` then moves every account to the new cost at its next
 * sign-in.
 */
export const PASSWORD_HASH_PARAMS = {
  /** KiB. */
  memoryCost: 19456,
  timeCost: 2,
  parallelism: 1,
} as const;

/**
 * The longest password any input accepts, in characters. The whole password
 * is hashed, which bcrypt never did (it read 72 bytes and dropped the rest),
 * so without a ceiling one request could make the server hash megabytes.
 * Far above anything a person or a password manager makes.
 */
export const PASSWORD_MAX_LENGTH = 1024;

/**
 * `Algorithm.Argon2id` and `Version.V0x13` of the library, by value: it
 * declares them as const enums and exports no such objects at run time, so a
 * build that compiles one file at a time would read `undefined` from them.
 */
const ARGON2ID: argon2.Algorithm = 2;
const ARGON2_V19: argon2.Version = 1;

const ARGON2 = '$argon2';
const CURRENT_FORM = '$argon2id$';

/** What an argon2 string says it was made with; null when it is not one. */
function readArgon2(stored: string): argon2.ParsedHashOptions | null {
  try {
    return argon2.parseOptions(stored);
  } catch {
    return null;
  }
}

/**
 * The form a password is stored in from now on. A fresh salt every time.
 *
 * The variant is not an option here: argon2id is what the library makes
 * unless told otherwise, the stored string says which one it is, and
 * `passwordHash.spec.ts` fails if that ever stops being `$argon2id$`.
 */
export function hashPassword(plain: string): Promise<string> {
  return argon2.hash(plain, PASSWORD_HASH_PARAMS);
}

/**
 * Whether `plain` is the password `stored` was made from. The stored string
 * names its own algorithm: an argon2 one is checked with the parameters it
 * carries, anything else goes to bcrypt, which is exactly the check every
 * account had before. A value that is no hash at all matches nothing.
 */
export async function verifyPassword(
  plain: string,
  stored: string,
): Promise<boolean> {
  if (stored.startsWith(ARGON2)) {
    // Read first: a damaged string is "no match", while a failure of the
    // hashing itself is an error and must not look like a wrong password.
    if (!readArgon2(stored)) return false;
    return argon2.verify(stored, plain);
  }
  return bcrypt.compare(plain, stored);
}

/**
 * Whether a hash that has just matched should be stored again: it was made
 * the older way, or as argon2id with less than `PASSWORD_HASH_PARAMS`. Never
 * true for a hash made with more, so nothing is weakened by signing in.
 */
export function passwordNeedsRehash(stored: string): boolean {
  if (!stored.startsWith(CURRENT_FORM)) return true;
  const made = readArgon2(stored);
  if (!made) return true;
  return (
    made.algorithm !== ARGON2ID ||
    made.version < ARGON2_V19 ||
    made.memoryCost < PASSWORD_HASH_PARAMS.memoryCost ||
    made.timeCost < PASSWORD_HASH_PARAMS.timeCost ||
    made.parallelism < PASSWORD_HASH_PARAMS.parallelism
  );
}
