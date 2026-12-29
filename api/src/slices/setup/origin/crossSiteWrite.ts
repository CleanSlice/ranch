import { Logger } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Request, RequestHandler, Response } from 'express';
import {
  AllowedOrigins,
  parseOriginList,
  type IAgentOriginSource,
} from './allowedOrigin';

/**
 * What stands between a page on another site and the routes here that write
 * without asking who is calling (RANCH-79, FR-040): first setup, sign-in,
 * registration, session renewal and sign-out, the share and widget routes.
 *
 * Such a page can make a visitor's browser send a request here with nobody
 * agreeing to it: a plain HTML form, posted. Three things are true of every
 * request made that way, and the two rules below stand on them:
 *
 *  - its body is one of the three types a form can send, never JSON: a JSON
 *    content type makes the browser ask first (a preflight), and CORS
 *    refuses that for an origin that is not allowed;
 *  - it cannot carry an `Authorization` header, for the same reason;
 *  - the browser marks it `Sec-Fetch-Site: cross-site`.
 *
 * **Rule 1, `refuseFormBodies`: no form-encoded body is read, on any
 * route.** No route here ever wanted one: the consoles, the widget, the
 * extension, the agent runtimes and the tool protocol send JSON, uploads
 * are multipart and read by the route that expects a file. The form parser
 * was simply on for every route, which made every public route that writes
 * something a form could drive. It is off (`bodyParser: false` in
 * `main.ts`, because Nest registers its own otherwise), and a form body is
 * answered 415 in words that say what to send, so that a script which
 * relied on it is told and not left with an empty body. The other two form
 * types were never read and are not now: `text/plain` reaches no parser,
 * multipart only a route's own.
 *
 * **Rule 2, `refuseCrossSiteWrites`: a write from another site is refused
 * unless its origin is allowed.** Rule 1 does not cover a route that needs
 * no body. So a request that is all of these is answered 403:
 *
 *  - its method writes (not GET, HEAD or OPTIONS);
 *  - the browser marks it cross-site;
 *  - it carries no `Authorization` header;
 *  - its origin is not one `AllowedOrigins` allows for that route, the list
 *    CORS answers from.
 *
 * Who passes, and why each must:
 *  - a request with no fetch metadata: an agent runtime, a script, a cron
 *    job, another server. Only a browser sends the header, and only a
 *    browser can be driven by somebody else's page;
 *  - a request with `Authorization`: the caller holds a credential of its
 *    own. A page cannot add that header for a visitor;
 *  - the consoles: on the API's own site the browser says `same-site`, on
 *    another site their origin is in `CORS_ORIGIN`, or they could not read
 *    an answer today;
 *  - the widget on a customer's site: allowed by its agent's own list for
 *    `/api/agent/:agentId/...`, as for CORS;
 *  - the browser extension, which renews its session with the cookie alone:
 *    an extension's origin is no web page, and an extension that means harm
 *    needs no form to do it.
 *
 * With no list configured (`CORS_ORIGIN` empty, a run from source) there is
 * nothing to check an origin against and rule 2 is off; rule 1 needs none.
 *
 * **One route is outside both rules: `POST /oauth/token` (RANCH-123).** It
 * is where an MCP client exchanges a sign-in code for its connection, the
 * exchange is form-encoded by its standard, and a client that runs in a
 * browser calls it from its own site. The two rules guard routes that act
 * on what the browser carries by itself (a cookie) or that write for an
 * unnamed caller. This one does neither: its answer depends on a code that
 * lives a minute and on the secret half of a pair only the client that
 * started the sign-in holds, and it reads no cookie. A page that posts
 * there for a visitor gets `invalid_grant`.
 */
export const FORM_BODY_ROUTE = '/oauth/token';

function isExchange(req: Request): boolean {
  return req.method === 'POST' && pathOf(req) === FORM_BODY_ROUTE;
}

export const FORM_BODY_REFUSED = {
  statusCode: 415,
  code: 'FORM_BODY_REFUSED',
  message:
    'This API does not read form-encoded bodies. Send the body as JSON with Content-Type: application/json.',
} as const;

export const CROSS_SITE_WRITE_REFUSED = {
  statusCode: 403,
  code: 'CROSS_SITE_WRITE',
  message:
    'This request was sent by a page on another site and was refused. Call the API from an allowed origin, or with an Authorization header.',
} as const;

const FORM_TYPE = 'application/x-www-form-urlencoded';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/** Origins of a browser extension's own pages. */
const EXTENSION_ORIGINS = [
  'chrome-extension://',
  'moz-extension://',
  'safari-web-extension://',
];

const logger = new Logger('OriginRules');

/** For a log line: where to, without the query, which may carry a secret. */
function pathOf(req: Request): string {
  return (req.originalUrl ?? req.url ?? '').split('?')[0].slice(0, 200);
}

/**
 * Whether the request has a body at all. `curl -X POST -d ''` names the
 * form type and sends nothing: there is nothing to refuse.
 */
function hasBody(req: Request): boolean {
  if (req.headers['transfer-encoding'] !== undefined) return true;
  const length = Number(req.headers['content-length']);
  return Number.isFinite(length) && length > 0;
}

function isFormEncoded(req: Request): boolean {
  const type = String(req.headers['content-type'] ?? '')
    .split(';')[0]
    .trim()
    .toLowerCase();
  return type === FORM_TYPE;
}

/** Rule 1. Registered before any body parser. */
export function refuseFormBodies(): RequestHandler {
  return (req, res, next) => {
    if (!isFormEncoded(req) || !hasBody(req) || isExchange(req)) return next();
    logger.warn(`Refused a form-encoded body: ${req.method} ${pathOf(req)}`);
    res.status(FORM_BODY_REFUSED.statusCode).json(FORM_BODY_REFUSED);
  };
}

/** Rule 2. Registered after CORS, which answers the preflights. */
export function refuseCrossSiteWrites(allowed: AllowedOrigins): RequestHandler {
  const refuse = (req: Request, res: Response, origin: string) => {
    // The origin is whatever the caller wrote: cut, and never trusted.
    logger.warn(
      `Refused a cross-site write: ${req.method} ${pathOf(req)} origin=${origin.slice(0, 120) || 'none'}`,
    );
    res
      .status(CROSS_SITE_WRITE_REFUSED.statusCode)
      .json(CROSS_SITE_WRITE_REFUSED);
  };

  return (req, res, next) => {
    if (!allowed.configured) return next();
    if (SAFE_METHODS.has(req.method) || isExchange(req)) return next();
    if (req.headers['sec-fetch-site'] !== 'cross-site') return next();
    if (req.headers.authorization) return next();

    const origin =
      typeof req.headers.origin === 'string' ? req.headers.origin : '';
    if (EXTENSION_ORIGINS.some((scheme) => origin.startsWith(scheme))) {
      return next();
    }
    if (!origin) return refuse(req, res, origin);
    allowed
      .allows(origin, req.originalUrl ?? req.url ?? '')
      .then((ok) => (ok ? next() : refuse(req, res, origin)))
      .catch(() => refuse(req, res, origin));
  };
}

/**
 * CORS and rule 2, from one `AllowedOrigins`, so that the origin CORS lets
 * read is exactly the origin that may write.
 *
 * CORS, for a request carrying an `Origin`: allowed when `AllowedOrigins`
 * says so, otherwise no CORS headers and the browser blocks the read. A
 * request without `Origin` (curl, another server, the same origin) is
 * always allowed: CORS only governs browsers. With no list configured every
 * origin is reflected.
 */
export function applyOriginRules(
  app: NestExpressApplication,
  options: { corsOrigin: string | undefined; agents: IAgentOriginSource },
): void {
  const allowed = new AllowedOrigins(
    parseOriginList(options.corsOrigin),
    options.agents,
  );
  if (!allowed.configured) {
    // No list configured (local development): reflect any origin.
    app.enableCors({ origin: true, credentials: true });
  } else {
    app.enableCors(
      (req: Request, cb: (err: Error | null, options: object) => void) => {
        const resolve = (allow: boolean) =>
          cb(null, { origin: allow, credentials: true });
        const origin = req.headers.origin;
        if (!origin) return resolve(true);
        allowed
          .allows(origin, req.url ?? '')
          .then(resolve)
          .catch(() => resolve(false));
      },
    );
  }
  app.use(refuseCrossSiteWrites(allowed));
}
