import { BadRequestException } from '@nestjs/common';

/**
 * A template install reads only the archive it was given (RANCH-79).
 *
 * A manifest names directories (`files.agent`, `files.paddock`) and the
 * install uploads what it finds there into the template, where whoever
 * installed it reads it back. So a manifest path is a path inside the
 * archive: relative, with no way up. This is the rule on the text; the
 * install service asks the disk as well, because a path that reads as
 * inside can still be a link to somewhere else.
 */

/** What a route answers, in `code`, for a manifest path that leaves the archive. */
export const TEMPLATE_PATH_OUTSIDE_ARCHIVE_CODE =
  'TEMPLATE_PATH_OUTSIDE_ARCHIVE';

/**
 * Whether `value` reads as a path inside the archive: relative, no drive,
 * no `..` segment, whichever separator it is written with.
 */
export function isArchiveRelativePath(value: string): boolean {
  if (value.includes('\0')) return false;
  const norm = value.replace(/\\/g, '/');
  if (norm.startsWith('/') || /^[A-Za-z]:/.test(norm)) return false;
  return !norm.split('/').some((segment) => segment === '..');
}

/**
 * The 400 for a manifest path that is not inside the archive. It names the
 * field of the manifest and nothing of the host's disk.
 */
export function outsideArchiveRefusal(field: string): BadRequestException {
  return new BadRequestException({
    statusCode: 400,
    error: 'Bad Request',
    code: TEMPLATE_PATH_OUTSIDE_ARCHIVE_CODE,
    field,
    message:
      `template.yaml: ${field} must be a path inside the template's own ` +
      'archive: relative, with no ".." and no link that leads out of it. ' +
      'Nothing was installed.',
  });
}
