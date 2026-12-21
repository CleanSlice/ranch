import { randomBytes } from 'crypto';
import {
  SEALED_PREFIX,
  SealedValueRefusal,
  isSealed,
  open,
  opens,
  seal,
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

  it('seals whatever it is given, text in the sealed form included', () => {
    const key = newKey();
    const once = seal(PLAIN, key, COLUMN);
    const again = seal(once, key, COLUMN);

    // Not passed through: it reads back as the text that was given.
    expect(again).not.toBe(once);
    expect(open(again, key, COLUMN)).toBe(once);
    expect(open(open(again, key, COLUMN), key, COLUMN)).toBe(PLAIN);
  });

  it('does not open in the same column of another model', () => {
    const key = newKey();
    const sealed = seal(PLAIN, key, 'Setting.value');

    expect(open(sealed, key, 'Setting.value')).toBe(PLAIN);
    expect(() => open(sealed, key, 'AssistantSettingPin.value')).toThrow(
      SealedValueRefusal,
    );
  });

  describe('a value bound to its row', () => {
    const row = (group: string, name: string) => ({
      column: 'Setting.value',
      row: [group, name],
    });

    it('opens in its row and in no other', () => {
      const key = newKey();
      const sealed = seal(PLAIN, key, row('integrations', 'github_pat'));

      expect(open(sealed, key, row('integrations', 'github_pat'))).toBe(PLAIN);
      expect(opens(sealed, key, row('integrations', 'github_pat'))).toBe(true);
      for (const other of [
        row('integrations', 'bridle_api_key'),
        row('general', 'github_pat'),
        // The same characters cut differently are another row.
        row('integrations.github', '_pat'),
        row('integrations', 'github_pat,'),
        { column: 'Setting.value' },
        { column: 'Setting.value', row: ['integrations'] },
        {
          column: 'AssistantSettingPin.value',
          row: ['integrations', 'github_pat'],
        },
      ]) {
        expect(opens(sealed, key, other)).toBe(false);
        expect(() => open(sealed, key, other)).toThrow(SealedValueRefusal);
      }
    });

    it('does not open where the column is not bound to a row, and the other way round', () => {
      const key = newKey();
      const unbound = seal(PLAIN, key, 'Setting.value');

      expect(opens(unbound, key, row('g', 'n'))).toBe(false);
      expect(opens(seal(PLAIN, key, row('g', 'n')), key, 'Setting.value')).toBe(
        false,
      );
    });

    it('never says what names the row in a refusal', () => {
      const key = newKey();
      const sealed = seal(PLAIN, key, {
        column: 'McpOauthState.codeVerifier',
        row: ['state-made-up-1'],
      });
      let message = '';
      try {
        open(sealed, key, {
          column: 'McpOauthState.codeVerifier',
          row: ['state-made-up-2'],
        });
      } catch (err) {
        message = (err as Error).message;
      }
      expect(message).toContain('McpOauthState.codeVerifier');
      expect(message).not.toContain('state-made-up');
    });
  });
});
