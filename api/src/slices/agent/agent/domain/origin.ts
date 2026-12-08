/**
 * An agent's allowed origins: what an entry may look like, and which browser
 * `Origin` it lets in (CLEAN-228, research R9; wildcards RANCH-44).
 *
 * An entry is scheme + host + optional port and nothing else — that is what a
 * browser sends in the `Origin` header. The host may start with `*.`, which
 * stands for any subdomain, however deep: `https://*.example.com` lets in
 * `https://shop.example.com` and `https://a.b.example.com`, and not
 * `https://example.com` itself, which is its own entry. Scheme and port are
 * never wild.
 *
 * This file exists three times, byte for byte (`api`, `admin`, `app`):
 * `scripts/origin-twin.test.ts` holds them together. It imports nothing.
 */

export type ParsedOrigin = { ok: true; origin: string } | { ok: false };

const ORIGIN =
  /^(https?):\/\/(\*\.)?([a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*|\[[0-9a-f:]+\])(:([0-9]{1,5}))?$/;

const SUBDOMAIN =
  /^[a-z0-9_]([a-z0-9_-]*[a-z0-9_])?(\.[a-z0-9_]([a-z0-9_-]*[a-z0-9_])?)*$/;

const WILDCARD = '://*.';

/**
 * A star over a whole top-level domain (`*.com`) would let in every site
 * there is, and one over an address means nothing: the host under it needs
 * two labels and a name at the end. `localhost` is the one single label
 * worth it, for development.
 */
function takesWildcard(host: string): boolean {
  if (host === 'localhost') return true;
  const labels = host.split('.');
  return (
    !host.startsWith('[') &&
    labels.length >= 2 &&
    !/^[0-9]+$/.test(labels[labels.length - 1] ?? '')
  );
}

export function parseOrigin(text: string): ParsedOrigin {
  // Scheme and host compare case-insensitively in a browser; store one form.
  let candidate = String(text ?? '')
    .trim()
    .toLowerCase();
  // A trailing slash is what people paste; it is stripped, not refused.
  while (candidate.endsWith('/')) candidate = candidate.slice(0, -1);
  const match = ORIGIN.exec(candidate);
  if (!match) return { ok: false };
  const [, scheme, star, host = '', , , , portPart, port] = match;
  if (port !== undefined && (Number(port) < 1 || Number(port) > 65535)) {
    return { ok: false };
  }
  if (star && !takesWildcard(host)) return { ok: false };
  // A browser leaves the default port out of `Origin`.
  const isDefault =
    (scheme === 'https' && port === '443') ||
    (scheme === 'http' && port === '80');
  return {
    ok: true,
    origin: isDefault
      ? candidate.slice(0, -(portPart ?? '').length)
      : candidate,
  };
}

function wildcardAllows(entry: string, origin: string): boolean {
  const parsed = parseOrigin(entry);
  if (!parsed.ok) return false;
  const at = parsed.origin.indexOf(WILDCARD);
  if (at === -1) return false;
  const head = `${parsed.origin.slice(0, at)}://`;
  const tail = `.${parsed.origin.slice(at + WILDCARD.length)}`;
  if (!origin.startsWith(head) || !origin.endsWith(tail)) return false;
  return SUBDOMAIN.test(origin.slice(head.length, -tail.length));
}

/** Whether a page at `origin` is on the list. */
export function originAllowed(
  allowed: readonly string[],
  origin: string,
): boolean {
  return allowed.some(
    (entry) => entry === origin || wildcardAllows(entry, origin),
  );
}
