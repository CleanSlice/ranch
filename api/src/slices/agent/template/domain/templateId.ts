import { BadRequestException } from '@nestjs/common';

/**
 * A template id is one path segment (RANCH-79).
 *
 * A template's files are kept under `templates/<id>/`, and storage works by
 * key prefix while every rule about who may change a template compares ids
 * exactly. An id that holds a separator sits inside another template's
 * prefix: installing `support/skills` wrote into the files of `support`
 * without ever being that template. So the id is a plain name wherever one
 * is accepted from outside (a manifest's `metadata.id`) and wherever a key
 * is built from one, which also keeps a row that already fails the rule
 * from building a key.
 *
 * Letters, digits, `-`, `_` and `.`; not starting with a dot, so `.` and
 * `..` are out with every hidden name.
 */
const TEMPLATE_ID_SHAPE = /^[A-Za-z0-9_-][A-Za-z0-9._-]*$/;

/**
 * 64: an id the API makes itself (`template-<uuid>`) is 45 characters, and a
 * name an author picks for a manifest is a short slug. The bound is there
 * because the id is the one part of a storage key that comes from somebody
 * else's file: a key is 1024 bytes in all, and what the id does not take is
 * left for the file's own path.
 */
export const TEMPLATE_ID_MAX = 64;

/** What a route answers, in `code`, for an id that fails the rule. */
export const TEMPLATE_ID_SHAPE_CODE = 'TEMPLATE_ID_SHAPE';

/** The rule as a person reads it. */
export const TEMPLATE_ID_RULE =
  `one plain name of letters, digits, "-", "_" and ".", ` +
  `not starting with a dot, ${TEMPLATE_ID_MAX} characters at most`;

// Not a type predicate on purpose: a string that fails the rule is still a
// string, and a caller goes on to name it.
export function isTemplateId(id: unknown): boolean {
  return (
    typeof id === 'string' &&
    id.length <= TEMPLATE_ID_MAX &&
    TEMPLATE_ID_SHAPE.test(id)
  );
}

/**
 * What a row made before the rule may still be: one path segment, whatever
 * else it holds. A space, an `@` or a seventieth character never put a
 * template's files inside another template's; a separator did. So a stored
 * id of one segment goes on building its key, and its template is read,
 * exported and copied into agents as before, while a new id has to pass
 * `isTemplateId`. Refusing every older row that only looks unusual would
 * leave it with no way out: it could not even be exported to be installed
 * again under a plain id.
 */
export function isStoredTemplateId(id: unknown): boolean {
  return (
    typeof id === 'string' &&
    id.length > 0 &&
    id !== '.' &&
    id !== '..' &&
    !/[/\\\0]/.test(id)
  );
}

/** The 400 for an id that fails the rule. The id itself is not repeated. */
export function templateIdRefusal(
  what = 'The template id',
): BadRequestException {
  return new BadRequestException({
    statusCode: 400,
    error: 'Bad Request',
    code: TEMPLATE_ID_SHAPE_CODE,
    message: `${what} must be ${TEMPLATE_ID_RULE}.`,
  });
}

export function assertTemplateId(id: unknown): void {
  if (!isTemplateId(id)) throw templateIdRefusal();
}

/**
 * `templates/<id>/`, the prefix a template's files are kept under. The only
 * place that key is spelled: an id that is not one segment builds none.
 * Asked with `isStoredTemplateId`, not the stricter rule for a new id, so
 * a row older than that rule keeps its files.
 */
export function templateKeyPrefix(id: string): string {
  if (!isStoredTemplateId(id)) throw templateIdRefusal();
  return `templates/${id}/`;
}
