import { createHash } from 'crypto';

/**
 * The checksum an import compares with what the object store holds (RANCH-79).
 *
 * The store names a single-part object by the MD5 of its bytes and returns it
 * as the ETag, so "is this file already there, unchanged" is answered without
 * downloading it: the same MD5, computed here over the bytes about to be
 * written. The algorithm is the store's choice, not ours.
 *
 * It is a checksum and nothing more. MD5 tells an edited file from an
 * untouched one; it does not resist someone building two files with the same
 * digest on purpose, so it must never sign, authorise or identify anything.
 * The worst a forged match does here is leave a file as it is, which is why a
 * checksum is enough (`weakDigest.scan.spec.ts` keeps it to this one place).
 */
export function etagChecksum(bytes: Buffer | string): string {
  return createHash('md5').update(bytes).digest('hex');
}
