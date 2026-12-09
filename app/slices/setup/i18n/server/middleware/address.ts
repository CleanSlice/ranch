import { resolveAddress } from '../../domain/address';

/**
 * One page, one address, answered by the app itself (RANCH-46): `/en/…`, a
 * trailing slash and a prefix in another case get one 301 to the page's
 * address; an address with no page gets a real 404 instead of the console's
 * shell with 200. The rules are `resolveAddress`; this only applies them.
 *
 * Here and not at a CDN: an install may have nothing in front of it, and the
 * answers must not depend on whether something is.
 */
export default defineEventHandler((event) => {
  const method = event.method;
  if (method !== 'GET' && method !== 'HEAD') return;

  const result = resolveAddress(event.path);
  if (result.kind === 'redirect') {
    return sendRedirect(event, result.location, result.status);
  }
  if (result.kind === 'notFound') {
    throw createError({
      statusCode: 404,
      statusMessage: 'Not Found',
      data: { language: result.language },
    });
  }

  // The root alone answers by the visitor (a remembered language or the
  // browser's): a cache in between must not hand one visitor's answer to the
  // next.
  const path = event.path.split('?')[0];
  if (path === '/') {
    setResponseHeader(event, 'Vary', 'Cookie, Accept-Language');
  }
});
