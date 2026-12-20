import { createCipheriv, createDecipheriv, randomBytes } from 'crypto';

/**
 * The form a stored secret takes once it is sealed (RANCH-79, K3).
 *
 *   enc:v<key version>:<base64url( nonce | ciphertext | tag )>
 *
 * AES-256-GCM. The nonce is 12 random bytes, fresh for every value, so the
 * same secret saved twice is two different strings. The tag is 16 bytes.
 * The key version is in the clear so that a later key does not need a
 * second format.
 *
 * A sealed value belongs to one place (`ISealBinding`): the model and the
 * column always, and the row as well where the row has a name of its own
 * that is known before the write and never changes. The place is
 * authenticated with the value and not stored, so a sealed value copied
 * into another table, another column or another such row does not open
 * there.
 *
 * A value that does not have this form is a legacy value: it was stored
 * before a key was set, and it is read as it is. Nothing a person or a
 * provider issues as a credential takes this form by accident (a prefix,
 * a version, then at least 28 bytes of base64url and nothing else).
 *
 * `seal` seals whatever it is given, text in the sealed form included:
 * this module never decides that a value "is sealed already". Only the
 * start pass may skip a value, and it does so for the stored value of the
 * very row it is about to write back, after that value opened for that
 * row (`startChecks/sealedState`).
 */
export const SEALED_PREFIX = 'enc:v';

/** The only key version this build seals with and opens. */
export const SECRETS_KEY_VERSION = 1;

const NONCE_BYTES = 12;
const TAG_BYTES = 16;
const KEY_BYTES = 32;
const ENVELOPE = /^enc:v([1-9]\d{0,3}):([A-Za-z0-9_-]+)$/;

export interface ISecretsKey {
  version: number;
  /** 32 bytes. */
  bytes: Buffer;
}

/** The place a sealed value belongs to. */
export interface ISealBinding {
  /** `Model.column`. The only part a message ever names. */
  column: string;
  /**
   * What names the row, in the order the column table gives. Absent for a
   * column whose rows have no name known before the write.
   */
  row?: readonly string[];
}

/**
 * Thrown when a sealed value cannot be opened: no key, another key, a value
 * changed after it was sealed, or one moved from another place. The message
 * names the column and the setting that holds the key. It never carries
 * the value, sealed or plain, nor what names the row.
 */
export class SealedValueRefusal extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SealedValueRefusal';
  }
}

const bindingOf = (binding: ISealBinding | string): ISealBinding =>
  typeof binding === 'string' ? { column: binding } : binding;

/**
 * The bytes authenticated with a value. `Model.column`, and for a column
 * bound to its row a line break and the row's name as JSON: a model or a
 * column name holds no line break, so the two forms cannot be confused.
 */
function associatedData(binding: ISealBinding): Buffer {
  return Buffer.from(
    binding.row
      ? `${binding.column}\n${JSON.stringify(binding.row)}`
      : binding.column,
    'utf8',
  );
}

function parts(value: unknown): { version: number; body: Buffer } | null {
  if (typeof value !== 'string') return null;
  const match = ENVELOPE.exec(value);
  if (!match) return null;
  const body = Buffer.from(match[2], 'base64url');
  // A nonce and a tag at the least; an empty value seals to exactly that.
  if (body.length < NONCE_BYTES + TAG_BYTES) return null;
  return { version: Number(match[1]), body };
}

/** Whether a stored value is in the sealed form. A legacy value is not. */
export function isSealed(value: unknown): value is string {
  return parts(value) !== null;
}

/** Seals `plain` for one place. `where` as a string is `Model.column` alone. */
export function seal(
  plain: string,
  key: ISecretsKey,
  where: ISealBinding | string,
): string {
  const binding = bindingOf(where);
  if (key.bytes.length !== KEY_BYTES) {
    throw new SealedValueRefusal(
      `${binding.column} was not sealed: the key in RANCH_SECRETS_KEY is not 32 bytes.`,
    );
  }
  const nonce = randomBytes(NONCE_BYTES);
  const cipher = createCipheriv('aes-256-gcm', key.bytes, nonce);
  cipher.setAAD(associatedData(binding));
  const body = Buffer.concat([
    nonce,
    cipher.update(plain, 'utf8'),
    cipher.final(),
    cipher.getAuthTag(),
  ]);
  return `${SEALED_PREFIX}${key.version}:${body.toString('base64url')}`;
}

/** Opens a value sealed for exactly this place, or refuses. */
export function open(
  sealed: string,
  key: ISecretsKey,
  where: ISealBinding | string,
): string {
  const binding = bindingOf(where);
  const envelope = parts(sealed);
  if (!envelope) {
    throw new SealedValueRefusal(
      `${binding.column} holds a value that is not in the sealed form; nothing was opened.`,
    );
  }
  if (envelope.version !== key.version) {
    throw new SealedValueRefusal(
      `${binding.column} is sealed with key version ${envelope.version}, and RANCH_SECRETS_KEY holds version ${key.version}. Set RANCH_SECRETS_KEY to the key this database was sealed with.`,
    );
  }
  const { body } = envelope;
  const nonce = body.subarray(0, NONCE_BYTES);
  const tag = body.subarray(body.length - TAG_BYTES);
  const ciphertext = body.subarray(NONCE_BYTES, body.length - TAG_BYTES);
  try {
    const decipher = createDecipheriv('aes-256-gcm', key.bytes, nonce);
    decipher.setAAD(associatedData(binding));
    decipher.setAuthTag(tag);
    return Buffer.concat([
      decipher.update(ciphertext),
      decipher.final(),
    ]).toString('utf8');
  } catch {
    // The reason of the cipher is dropped on purpose: it says nothing a
    // person can act on, and nothing of the value belongs in a message.
    throw new SealedValueRefusal(
      `${binding.column} holds a sealed value that the key in RANCH_SECRETS_KEY does not open here: it was sealed with another key, changed after it was sealed, or copied from another place. Set RANCH_SECRETS_KEY to the key this database was sealed with.`,
    );
  }
}

/** Whether `value` is a sealed value that this key opens for this place. */
export function opens(
  value: unknown,
  key: ISecretsKey,
  where: ISealBinding | string,
): boolean {
  if (!isSealed(value)) return false;
  try {
    open(value, key, where);
    return true;
  } catch {
    return false;
  }
}
