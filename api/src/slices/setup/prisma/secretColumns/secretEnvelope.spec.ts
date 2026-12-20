import { randomBytes } from 'crypto';
import {
  SEALED_PREFIX,
  SealedValueRefusal,
  isSealed,
  open,
  seal,
  sealOnce,
  type ISecretsKey,
} from './secretEnvelope';

// Every key here is made in the test that uses it; none is a value anybody
// could have set.
const newKey = (): ISecretsKey => ({ version: 1, bytes: randomBytes(32) });

const COLUMN = 'LlmCredential.apiKey';
const PLAIN = 'sk-made-up-0000-not-a-key';

describe('secretEnvelope', () => {
  it('opens what it sealed, and the sealed form holds no trace of the value', () => {
    const key = newKey();
    const sealed = seal(PLAIN, key, COLUMN);

    expect(sealed.startsWith(`${SEALED_PREFIX}1:`)).toBe(true);
    expect(sealed).not.toContain(PLAIN);
    expect(
      Buffer.from(sealed.split(':')[2], 'base64url').toString(),
    ).not.toContain(PLAIN);
    expect(open(sealed, key, COLUMN)).toBe(PLAIN);
  });

  it('round-trips an empty value, a long one and one that is not ASCII', () => {
    const key = newKey();
    for (const value of [
      '',
      'x'.repeat(20_000),
      'ключ-значение ✓ {"X-Foo":"v"}',
    ]) {
      expect(open(seal(value, key, COLUMN), key, COLUMN)).toBe(value);
    }
  });

  it('takes a fresh nonce for every value: the same value seals differently each time', () => {
    const key = newKey();
    const sealed = new Set(
      Array.from({ length: 50 }, () => seal(PLAIN, key, COLUMN)),
    );
    expect(sealed.size).toBe(50);
    for (const value of sealed) expect(open(value, key, COLUMN)).toBe(PLAIN);
  });

  it('refuses a value that was changed after it was sealed', () => {
    const key = newKey();
    const sealed = seal(PLAIN, key, COLUMN);
    const body = Buffer.from(sealed.split(':')[2], 'base64url');
    // One bit of every part in turn: the nonce, the ciphertext, the tag.
    for (const at of [0, 12, body.length - 1]) {
      const changed = Buffer.from(body);
      changed[at] ^= 0x01;
      const tampered = `${SEALED_PREFIX}1:${changed.toString('base64url')}`;
      expect(() => open(tampered, key, COLUMN)).toThrow(SealedValueRefusal);
    }
  });

  it('refuses another key, and says which setting holds the key without saying a value', () => {
    const sealed = seal(PLAIN, newKey(), COLUMN);
    let message = '';
    try {
      open(sealed, newKey(), COLUMN);
    } catch (err) {
      expect(err).toBeInstanceOf(SealedValueRefusal);
      message = (err as Error).message;
    }
    expect(message).toContain('RANCH_SECRETS_KEY');
    expect(message).toContain(COLUMN);
    expect(message).not.toContain(PLAIN);
    expect(message).not.toContain(sealed);
  });

  it('refuses a value moved to another column', () => {
    const key = newKey();
    const sealed = seal(PLAIN, key, COLUMN);
    expect(() => open(sealed, key, 'McpServer.authValue')).toThrow(
      SealedValueRefusal,
    );
  });

  it('refuses a value sealed under a key version this build does not hold', () => {
    const key = newKey();
    const sealed = seal(PLAIN, key, COLUMN).replace(
      `${SEALED_PREFIX}1:`,
      `${SEALED_PREFIX}2:`,
    );
    expect(() => open(sealed, key, COLUMN)).toThrow(SealedValueRefusal);
  });

  it('recognises a legacy value by the missing prefix', () => {
    const key = newKey();
    expect(isSealed(seal(PLAIN, key, COLUMN))).toBe(true);

    for (const legacy of [
      PLAIN,
      '',
      'Bearer abc.def.ghi',
      '{"X-Foo":"value"}',
      'https://hooks.example.com/services/T000/B000/XXXX',
      'ap_AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',
      // The prefix alone, or with too little after it to be a nonce and a
      // tag, is not an envelope.
      'enc:v1:',
      'enc:v1:c2hvcnQ',
      'enc:v:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',
      'ENC:V1:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',
      ' enc:v1:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',
    ]) {
      expect(isSealed(legacy)).toBe(false);
    }
    for (const notAString of [null, undefined, 7, {}, ['enc:v1:']]) {
      expect(isSealed(notAString)).toBe(false);
    }
  });

  it('never seals a value twice', () => {
    const key = newKey();
    const once = sealOnce(PLAIN, key, COLUMN);
    const twice = sealOnce(once, key, COLUMN);

    expect(twice).toBe(once);
    expect(open(twice, key, COLUMN)).toBe(PLAIN);
  });

  it('seals a plain value that only looks like an envelope, so it reads back as written', () => {
    const key = newKey();
    // Sealed for another column: under this one it does not open, so here it
    // is somebody's text, and text is sealed.
    const lookalike = seal('other', key, 'McpServer.authValue');
    const stored = sealOnce(lookalike, key, COLUMN);

    expect(stored).not.toBe(lookalike);
    expect(open(stored, key, COLUMN)).toBe(lookalike);
  });
});
