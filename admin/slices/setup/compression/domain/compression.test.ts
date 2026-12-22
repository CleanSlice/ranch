import { describe, expect, test } from 'bun:test';
import { isCompressibleType, pickEncoding } from './compression';

describe('pickEncoding', () => {
  test('a browser that takes both gets brotli', () => {
    expect(pickEncoding('gzip, deflate, br, zstd')).toBe('br');
  });

  test('a client that takes gzip only gets gzip', () => {
    expect(pickEncoding('gzip, deflate')).toBe('gzip');
  });

  test('no header, or nothing we speak, means the page as it is', () => {
    expect(pickEncoding(undefined)).toBe(null);
    expect(pickEncoding('')).toBe(null);
    expect(pickEncoding('identity')).toBe(null);
    expect(pickEncoding('deflate, zstd')).toBe(null);
  });

  test('q=0 refuses an encoding instead of accepting it', () => {
    expect(pickEncoding('br;q=0, gzip')).toBe('gzip');
    expect(pickEncoding('br; q=0.0, gzip;q=0')).toBe(null);
    expect(pickEncoding('br;q=0.5')).toBe('br');
  });

  test('names are read whatever their case and spacing', () => {
    expect(pickEncoding('  GZIP ,  Br ')).toBe('br');
  });
});

describe('isCompressibleType', () => {
  test('pages, data and scripts compress', () => {
    expect(isCompressibleType('text/html;charset=utf-8')).toBe(true);
    expect(isCompressibleType('application/json')).toBe(true);
    expect(isCompressibleType('application/javascript; charset=utf-8')).toBe(true);
    expect(isCompressibleType('application/manifest+json')).toBe(true);
    expect(isCompressibleType('image/svg+xml')).toBe(true);
  });

  test('media is compressed already, and an unknown type is left alone', () => {
    expect(isCompressibleType('image/webp')).toBe(false);
    expect(isCompressibleType('video/mp4')).toBe(false);
    expect(isCompressibleType('font/woff2')).toBe(false);
    expect(isCompressibleType(undefined)).toBe(false);
  });
});
