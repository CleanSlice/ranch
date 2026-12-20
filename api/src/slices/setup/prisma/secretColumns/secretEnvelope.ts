import { createCipheriv, createDecipheriv, randomBytes } from 'crypto';

/**
 * The form a stored secret takes once it is sealed (RANCH-79, K3).
 *
 *   enc:v<key version>:<base64url( nonce | ciphertext | tag )>
 *
 * AES-256-GCM. The nonce is 12 random bytes, fresh for every value, so the
 * same secret saved twice is two different strings. The tag is 16 bytes.
 * The name of the column (`Model.column`) is authenticated with the value
 * and not stored: a sealed value copied into another column does not open
 * there. The key version is in the clear so that a later key does not need
 * a second format.
 *
 * A value that does not have this form is a legacy value: it was stored
 * before a key was set, and it is read as it is. Nothing a person or a
 * provider issues as a credential takes this form by accident (a prefix,
 * a version, then at least 28 bytes of base64url and nothing else), and
 * the write path seals whatever it is given under a key, a lookalike
 * included (`sealOnce`), so with a key set every stored value of this form
 * is one this module made.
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

/**
 * Thrown when a sealed value cannot be opened: no key, another key, a value
 * changed after it was sealed, or one moved from another column. The
 * message names the column and the setting that holds the key. It never
 * carries the value, sealed or plain.
 */
export class SealedValueRefusal extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SealedValueRefusal';
  }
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

export function seal(plain: string, key: ISecretsKey, column: string): string {
  if (key.bytes.length !== KEY_BYTES) {
    throw new SealedValueRefusal(
      `${column} was not sealed: the key in RANCH_SECRETS_KEY is not 32 bytes.`,
    );
  }
  const nonce = randomBytes(NONCE_BYTES);
  const cipher = createCipheriv('aes-256-gcm', key.bytes, nonce);
  cipher.setAAD(Buffer.from(column, 'utf8'));
  const body = Buffer.concat([
    nonce,
    cipher.update(plain, 'utf8'),
    cipher.final(),
    cipher.getAuthTag(),
  ]);
  return `${SEALED_PREFIX}${key.version}:${body.toString('base64url')}`;
}

export function open(sealed: string, key: ISecretsKey, column: string): string {
  const envelope = parts(sealed);
  if (!envelope) {
    throw new SealedValueRefusal(
      `${column} holds a value that is not in the sealed form; nothing was opened.`,
    );
  }
  if (envelope.version !== key.version) {
    throw new SealedValueRefusal(
      `${column} is sealed with key version ${envelope.version}, and RANCH_SECRETS_KEY holds version ${key.version}. Set RANCH_SECRETS_KEY to the key this database was sealed with.`,
    );
  }
  const { body } = envelope;
  const nonce = body.subarray(0, NONCE_BYTES);
  const tag = body.subarray(body.length - TAG_BYTES);
  const ciphertext = body.subarray(NONCE_BYTES, body.length - TAG_BYTES);
  try {
    const decipher = createDecipheriv('aes-256-gcm', key.bytes, nonce);
    decipher.setAAD(Buffer.from(column, 'utf8'));
    decipher.setAuthTag(tag);
    return Buffer.concat([
      decipher.update(ciphertext),
      decipher.final(),
    ]).toString('utf8');
  } catch {
    // The reason of the cipher is dropped on purpose: it says nothing a
    // person can act on, and nothing of the value belongs in a message.
    throw new SealedValueRefusal(
      `${column} holds a sealed value that the key in RANCH_SECRETS_KEY does not open: it was sealed with another key, changed after it was sealed, or copied from another column. Set RANCH_SECRETS_KEY to the key this database was sealed with.`,
    );
  }
}

/** Whether `value` is a sealed value that this key opens for this column. */
export function opens(
  value: unknown,
  key: ISecretsKey,
  column: string,
): boolean {
  if (!isSealed(value)) return false;
  try {
    open(value, key, column);
    return true;
  } catch {
    return false;
  }
}

/**
 * Seals a value on its way into the database, once. A value that this key
 * already opens for this column is passed as it is: that is what a caller
 * holds when it read a row past the sealed layer and writes it back, and
 * sealing it again would store an envelope of an envelope. Anything else is
 * sealed, including text that only has the look of an envelope, so that it
 * reads back exactly as it was written.
 */
export function sealOnce(
  value: string,
  key: ISecretsKey,
  column: string,
): string {
  return opens(value, key, column) ? value : seal(value, key, column);
}
