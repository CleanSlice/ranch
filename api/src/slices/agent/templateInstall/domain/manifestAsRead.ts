/**
 * The manifest presenter lives with the template it is read from
 * (RANCH-79): the template slice applies it to every row it answers, and
 * must not import from this slice, which imports it. An install preview
 * still reaches it here.
 */
export { manifestAsRead } from '#/agent/template/domain/manifestAsRead';
