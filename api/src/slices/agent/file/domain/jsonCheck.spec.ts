import { jsonErrorPosition } from './jsonCheck';

/**
 * V8 has worded JSON.parse errors three ways across versions; the editor
 * shows line/col for all of them. Each shape is pinned here so a Node
 * upgrade that changes the wording is caught, not silently degraded.
 */
describe('jsonErrorPosition', () => {
  const content = '{\n  "a": 1,\n  "b": tru\n}';

  it('reads the "(line L column C)" shape', () => {
    expect(
      jsonErrorPosition(content, 'Unexpected token x (line 3 column 8)'),
    ).toEqual({ line: 3, col: 8 });
  });

  it('reads the "at position N" shape and derives line/col from the content', () => {
    // Position 14 is the opening quote of "b" on line 3, column 3.
    expect(
      jsonErrorPosition(content, 'Unexpected token x in JSON at position 14'),
    ).toEqual({ line: 3, col: 3 });
  });

  it('reads the context shape, where the snippet ends at the bad token', () => {
    expect(
      jsonErrorPosition(
        content,
        'Unexpected token \'\n\', ..."  "b": tru\n}" is not valid JSON',
      ),
    ).toEqual({ line: 4, col: 1 });
  });

  it('locates a real JSON.parse error in multi-line input', () => {
    let message = '';
    try {
      JSON.parse(content);
    } catch (err) {
      message = (err as Error).message;
    }
    const at = jsonErrorPosition(content, message);
    expect(at).not.toBeNull();
    expect(at?.line).toBeGreaterThanOrEqual(3);
  });

  it('returns null for a message with no position information', () => {
    expect(jsonErrorPosition(content, 'something else went wrong')).toBeNull();
  });

  it('returns null when the context snippet is not in the content', () => {
    expect(
      jsonErrorPosition(content, 'Unexpected token \'x\', "zzz" is not valid JSON'),
    ).toBeNull();
  });
});
