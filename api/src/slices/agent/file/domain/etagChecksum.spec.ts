import { etagChecksum } from './etagChecksum';

/**
 * The checksum an import compares with the object store's ETag (RANCH-79).
 * The values below are the published MD5 of those bytes: the function has to
 * give exactly what the store gives, or every file reads as changed.
 */
describe('etagChecksum', () => {
  it('is the hex MD5 of the bytes, which is what the store calls a single-part object', () => {
    expect(etagChecksum(Buffer.from('hi'))).toBe(
      '49f68a5c8493ec2c0bf489821c21fc3b',
    );
  });

  it('gives an empty file the checksum of no bytes', () => {
    expect(etagChecksum(Buffer.alloc(0))).toBe(
      'd41d8cd98f00b204e9800998ecf8427e',
    );
  });

  it('reads text as its bytes', () => {
    expect(etagChecksum('hi')).toBe(etagChecksum(Buffer.from('hi')));
  });
});
