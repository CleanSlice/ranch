import * as fs from 'fs';
import * as path from 'path';
import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  UploadedFile,
  UseInterceptors,
  ValidationPipe,
} from '@nestjs/common';
import {
  FileInterceptor,
  type NestExpressApplication,
} from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { IsEmail, IsString, MinLength } from 'class-validator';
import { json } from 'express';
import * as request from 'supertest';

import { AllowedOrigins, parseOriginList } from './allowedOrigin';
import { applyOriginRules, refuseFormBodies } from './crossSiteWrite';

/**
 * RANCH-79 (A28, FR-040). A page on another site can make a browser send a
 * request here without asking anybody: a plain HTML form, posted. It cannot
 * set a JSON content type or an Authorization header that way, and the
 * browser marks the request as coming from another site. Two rules, each
 * global, stand on those three facts:
 *
 *  1. this API reads no form-encoded body, on any route;
 *  2. a write the browser marks cross-site, carrying no Authorization, is
 *     refused unless its origin is one CORS allows for that route.
 *
 * The small application below is built the way `main.ts` builds the real
 * one; the last block reads `main.ts` to see that it still does.
 */

const CONSOLE = 'https://console.example.com';
const APP = 'https://app.example.com';
const SHOP = 'https://shop.example.com';
const ELSEWHERE = 'https://elsewhere.example.net';

const world = { owners: [] as string[], signOuts: 0 };

class OwnerDto {
  @IsEmail()
  email!: string;

  @IsString()
  @MinLength(8)
  password!: string;
}

@Controller()
class ProbeController {
  /** First setup: public, and it writes. */
  @Post('setup/init')
  init(@Body() dto: OwnerDto) {
    world.owners.push(dto.email);
    return { created: dto.email };
  }

  /** A public writer that reads no body at all: the cookie is its input. */
  @Post('auth/logout')
  @HttpCode(200)
  logout() {
    world.signOuts++;
    return { ok: true };
  }

  /** The widget's route, called from customers' sites on purpose. */
  @Post('api/agent/:agentId/message')
  message(@Param('agentId') agentId: string, @Body() body: { text?: string }) {
    return { agentId, text: body?.text };
  }

  /** An upload: multipart, read by the route's own interceptor. */
  @Post('upload')
  @UseInterceptors(FileInterceptor('file'))
  upload(@UploadedFile() file: { originalname: string; size: number }) {
    return { name: file?.originalname, size: file?.size };
  }

  /** The tool protocol: JSON-RPC from an agent runtime. */
  @Post('mcp/messages')
  @HttpCode(200)
  tool(@Body() body: { method?: string }) {
    return { method: body?.method };
  }

  @Get('probe')
  read() {
    return { ok: true };
  }
}

const agents = {
  reads: 0,
  findById(id: string) {
    agents.reads++;
    return Promise.resolve(
      id === 'agent-shop'
        ? { allowedOrigins: [SHOP, 'https://*.partner.example.com'] }
        : null,
    );
  },
};

/** The application, wired as `bootstrap()` in `main.ts` wires the real one. */
async function createApp(
  corsOrigin: string | undefined = `${CONSOLE}, ${APP}`,
): Promise<NestExpressApplication> {
  const moduleRef = await Test.createTestingModule({
    controllers: [ProbeController],
  }).compile();
  const app = moduleRef.createNestApplication<NestExpressApplication>({
    bodyParser: false,
  });
  app.use(refuseFormBodies());
  app.use(json({ limit: '2mb' }));
  app.useGlobalPipes(new ValidationPipe({ transform: true, whitelist: true }));
  applyOriginRules(app, { corsOrigin, agents });
  await app.init();
  return app;
}

const OWNER = { email: 'owner@example.com', password: 'correct-horse' };
const OWNER_FORM = 'email=owner%40example.com&password=correct-horse';

let app: NestExpressApplication;

beforeEach(() => {
  world.owners = [];
  world.signOuts = 0;
  agents.reads = 0;
});

afterEach(async () => {
  await app?.close();
});

describe('a form-encoded body is read on no route (RANCH-79)', () => {
  const FORM_REFUSAL = {
    statusCode: 415,
    code: 'FORM_BODY_REFUSED',
    message:
      'This API does not read form-encoded bodies. Send the body as JSON with Content-Type: application/json.',
  };

  it('refuses a form posted to first setup, in words that say what to send instead; no Owner is created', async () => {
    app = await createApp();

    const res = await request(app.getHttpServer())
      .post('/setup/init')
      .type('form')
      .send(OWNER_FORM);

    expect(res.status).toBe(415);
    expect(res.body).toEqual(FORM_REFUSAL);
    expect(world.owners).toEqual([]);
  });

  it('refuses it on a route that reads no body too: the form is what is refused, not its fields', async () => {
    app = await createApp();

    const res = await request(app.getHttpServer())
      .post('/auth/logout')
      .type('form')
      .send('x=1');

    expect(res.status).toBe(415);
    expect(world.signOuts).toBe(0);
  });

  it.each([
    'application/x-www-form-urlencoded; charset=UTF-8',
    'Application/X-WWW-Form-Urlencoded',
  ])('knows the type however it is written: %s', async (contentType) => {
    app = await createApp();

    const res = await request(app.getHttpServer())
      .post('/setup/init')
      .set('Content-Type', contentType)
      .send(OWNER_FORM);

    expect(res.status).toBe(415);
    expect(world.owners).toEqual([]);
  });

  it('lets through a request that names the form type and sends no body: `curl -X POST -d ""`', async () => {
    app = await createApp();

    const res = await request(app.getHttpServer())
      .post('/auth/logout')
      .set('Content-Type', 'application/x-www-form-urlencoded')
      .set('Content-Length', '0');

    expect(res.status).toBe(200);
    expect(world.signOuts).toBe(1);
  });

  it('reads JSON as before', async () => {
    app = await createApp();

    const res = await request(app.getHttpServer())
      .post('/setup/init')
      .send(OWNER);

    expect(res.status).toBe(201);
    expect(world.owners).toEqual([OWNER.email]);
  });

  it('reads a JSON body larger than the parser default, as before', async () => {
    app = await createApp();

    const res = await request(app.getHttpServer())
      .post('/api/agent/agent-shop/message')
      .send({ text: 'x'.repeat(1_500_000) });

    expect(res.status).toBe(201);
    expect((res.body as { text: string }).text).toHaveLength(1_500_000);
  });

  it('does not read JSON sent as text/plain, the other body a form can send: nothing parses it', async () => {
    app = await createApp();

    const res = await request(app.getHttpServer())
      .post('/setup/init')
      .set('Content-Type', 'text/plain')
      .send(JSON.stringify(OWNER));

    expect(res.status).toBe(400);
    expect(world.owners).toEqual([]);
  });

  it('still takes an upload: multipart is read by the route that expects a file', async () => {
    app = await createApp();

    const res = await request(app.getHttpServer())
      .post('/upload')
      .attach('file', Buffer.from('hello'), 'note.txt');

    expect(res.status).toBe(201);
    expect(res.body).toEqual({ name: 'note.txt', size: 5 });
  });

  it('still reads a call of the tool protocol', async () => {
    app = await createApp();

    const res = await request(app.getHttpServer())
      .post('/mcp/messages')
      .send({ jsonrpc: '2.0', id: 1, method: 'tools/list' });

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ method: 'tools/list' });
  });

  it('is refused with no origin list configured as well: this rule needs none', async () => {
    app = await createApp('');

    const res = await request(app.getHttpServer())
      .post('/setup/init')
      .type('form')
      .send(OWNER_FORM);

    expect(res.status).toBe(415);
  });

  // Why `bodyParser: false` is in `main.ts` and not only the removal of one
  // line: Nest registers its own form parser when it is not told otherwise.
  it('would be read by an application created the default way', async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [ProbeController],
    }).compile();
    app = moduleRef.createNestApplication<NestExpressApplication>();
    app.useGlobalPipes(new ValidationPipe({ transform: true }));
    await app.init();

    const res = await request(app.getHttpServer())
      .post('/setup/init')
      .type('form')
      .send(OWNER_FORM);

    expect(res.status).toBe(201);
    expect(world.owners).toEqual([OWNER.email]);
  });
});

describe('a write from another site is refused unless its origin is allowed (RANCH-79)', () => {
  const CROSS_SITE_REFUSAL = {
    statusCode: 403,
    code: 'CROSS_SITE_WRITE',
    message:
      'This request was sent by a page on another site and was refused. Call the API from an allowed origin, or with an Authorization header.',
  };

  const crossSite = (
    target: NestExpressApplication,
    route: string,
    origin: string | null,
  ) => {
    const call = request(target.getHttpServer())
      .post(route)
      .set('Sec-Fetch-Site', 'cross-site');
    return origin === null ? call : call.set('Origin', origin);
  };

  it('refuses first setup driven from a site that is not on the list; no Owner is created', async () => {
    app = await createApp();

    const res = await crossSite(app, '/setup/init', ELSEWHERE).send(OWNER);

    expect(res.status).toBe(403);
    expect(res.body).toEqual(CROSS_SITE_REFUSAL);
    expect(world.owners).toEqual([]);
  });

  it('refuses a write that needs no body, which no content-type rule would stop', async () => {
    app = await createApp();

    const res = await crossSite(app, '/auth/logout', ELSEWHERE);

    expect(res.status).toBe(403);
    expect(world.signOuts).toBe(0);
  });

  it.each([CONSOLE, APP])(
    'lets a console on its own site through: %s',
    async (origin) => {
      app = await createApp();

      const res = await crossSite(app, '/setup/init', origin).send(OWNER);

      expect(res.status).toBe(201);
    },
  );

  it('lets through a request with no fetch metadata: a script, an agent runtime, a cron job', async () => {
    app = await createApp();

    const res = await request(app.getHttpServer())
      .post('/setup/init')
      .send(OWNER);

    expect(res.status).toBe(201);
  });

  it.each(['same-origin', 'same-site', 'none'])(
    'lets through what the browser does not mark cross-site: %s',
    async (site) => {
      app = await createApp();

      const res = await request(app.getHttpServer())
        .post('/auth/logout')
        .set('Sec-Fetch-Site', site)
        .set('Origin', ELSEWHERE);

      expect(res.status).toBe(200);
    },
  );

  it('lets through a caller that shows a credential of its own: a page cannot add that header for somebody else', async () => {
    app = await createApp();

    const res = await crossSite(app, '/mcp/messages', ELSEWHERE)
      .set('Authorization', 'Bearer a-token')
      .send({ method: 'tools/list' });

    expect(res.status).toBe(200);
  });

  it.each([
    'chrome-extension://abcdefghijklmnopabcdefghijklmnop',
    'moz-extension://0f0f0f0f-0f0f-4f0f-8f0f-0f0f0f0f0f0f',
    'safari-web-extension://0F0F0F0F-0F0F-4F0F-8F0F-0F0F0F0F0F0F',
  ])(
    'lets the browser extension renew its session, which it does with the cookie alone: %s',
    async (origin) => {
      app = await createApp();

      const res = await crossSite(app, '/auth/logout', origin);

      expect(res.status).toBe(200);
    },
  );

  it('lets the widget write to its agent from an origin on that agent’s own list, a subdomain wildcard included', async () => {
    app = await createApp();

    for (const origin of [SHOP, 'https://eu.partner.example.com']) {
      const res = await crossSite(
        app,
        '/api/agent/agent-shop/message',
        origin,
      ).send({ text: 'hello' });
      expect(res.status).toBe(201);
    }
  });

  it('does not take one agent’s list for another agent, or for a route that is not the agent’s', async () => {
    app = await createApp();

    const other = await crossSite(
      app,
      '/api/agent/agent-other/message',
      SHOP,
    ).send({ text: 'hello' });
    const setup = await crossSite(app, '/setup/init', SHOP).send(OWNER);

    expect(other.status).toBe(403);
    expect(setup.status).toBe(403);
    expect(world.owners).toEqual([]);
  });

  it.each([['null'], [null]])(
    'refuses a cross-site write whose origin is %p: nothing to find on a list',
    async (origin) => {
      app = await createApp();

      const res = await crossSite(app, '/auth/logout', origin);

      expect(res.status).toBe(403);
      expect(world.signOuts).toBe(0);
    },
  );

  it('refuses an upload driven from another site, and takes one that carries a credential', async () => {
    app = await createApp();

    const driven = await crossSite(app, '/upload', ELSEWHERE).attach(
      'file',
      Buffer.from('hello'),
      'note.txt',
    );
    const own = await crossSite(app, '/upload', ELSEWHERE)
      .set('Authorization', 'Bearer a-token')
      .attach('file', Buffer.from('hello'), 'note.txt');

    expect(driven.status).toBe(403);
    expect(own.status).toBe(201);
  });

  it('leaves reading alone: a cross-site GET is CORS’s business, as before', async () => {
    app = await createApp();

    const res = await request(app.getHttpServer())
      .get('/probe')
      .set('Sec-Fetch-Site', 'cross-site')
      .set('Origin', ELSEWHERE);

    expect(res.status).toBe(200);
    expect(res.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('checks nothing when no list is configured: there is no list to be on', async () => {
    app = await createApp('');

    const res = await crossSite(app, '/setup/init', ELSEWHERE).send(OWNER);

    expect(res.status).toBe(201);
  });
});

describe('CORS answers as it did, from the same list (RANCH-79)', () => {
  const preflight = (
    target: NestExpressApplication,
    route: string,
    origin: string,
  ) =>
    request(target.getHttpServer())
      .options(route)
      .set('Origin', origin)
      .set('Access-Control-Request-Method', 'POST')
      .set('Access-Control-Request-Headers', 'content-type');

  it('allows a console origin with credentials, and says nothing to an origin off the list', async () => {
    app = await createApp();

    const allowed = await preflight(app, '/setup/init', CONSOLE);
    const refused = await preflight(app, '/setup/init', ELSEWHERE);

    expect(allowed.headers['access-control-allow-origin']).toBe(CONSOLE);
    expect(allowed.headers['access-control-allow-credentials']).toBe('true');
    expect(refused.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('allows an agent’s own origin on that agent’s routes and nowhere else', async () => {
    app = await createApp();

    const widget = await preflight(app, '/api/agent/agent-shop/message', SHOP);
    const elsewhere = await preflight(app, '/setup/init', SHOP);

    expect(widget.headers['access-control-allow-origin']).toBe(SHOP);
    expect(elsewhere.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('reflects any origin when no list is configured', async () => {
    app = await createApp('');

    const res = await preflight(app, '/setup/init', ELSEWHERE);

    expect(res.headers['access-control-allow-origin']).toBe(ELSEWHERE);
  });
});

describe('AllowedOrigins', () => {
  it('reads CORS_ORIGIN as a list, blanks dropped', () => {
    expect(parseOriginList(` ${CONSOLE} ,, ${APP},`)).toEqual([CONSOLE, APP]);
    expect(parseOriginList(undefined)).toEqual([]);
    expect(parseOriginList('  ')).toEqual([]);
  });

  it('says whether a list is configured at all', () => {
    expect(new AllowedOrigins([], agents).configured).toBe(false);
    expect(new AllowedOrigins([CONSOLE], agents).configured).toBe(true);
  });

  it('reads an agent’s list once in half a minute, and again after it', async () => {
    let now = 1_000_000;
    const allowed = new AllowedOrigins([CONSOLE], agents, () => now);
    const route = '/api/agent/agent-shop/message?since=4';

    expect(await allowed.allows(SHOP, route)).toBe(true);
    expect(await allowed.allows(ELSEWHERE, route)).toBe(false);
    expect(agents.reads).toBe(1);

    now += 30_001;
    expect(await allowed.allows(SHOP, route)).toBe(true);
    expect(agents.reads).toBe(2);
  });

  it('allows nothing on an agent it cannot read, and nothing on a path that names none', async () => {
    const failing = {
      findById: () => Promise.reject(new Error('database is down')),
    };
    const allowed = new AllowedOrigins([CONSOLE], failing);

    expect(await allowed.allows(SHOP, '/api/agent/agent-shop/message')).toBe(
      false,
    );
    expect(await allowed.allows(SHOP, '/api/agent/%E0%A4%A/message')).toBe(
      false,
    );
    expect(await allowed.allows(SHOP, '/agents')).toBe(false);
  });
});

describe('main.ts wires both rules for the real application (RANCH-79)', () => {
  const source = fs.readFileSync(
    path.join(__dirname, '..', '..', '..', 'main.ts'),
    'utf8',
  );

  it('tells Nest not to register its own body parsers, the form parser among them', () => {
    expect(source).toMatch(
      /NestFactory\.create<NestExpressApplication>\(\s*AppModule,\s*\{[^}]*bodyParser:\s*false/,
    );
  });

  it('registers one form parser, for the sign-in exchange alone (RANCH-123)', () => {
    expect(source.split('urlencoded(').length - 1).toBe(1);
    expect(source).toContain('app.use(FORM_BODY_ROUTE, urlencoded(');
  });

  it('refuses form bodies before anything parses a body', () => {
    const refusal = source.indexOf('app.use(refuseFormBodies())');
    const parser = source.indexOf('app.use(json(');

    expect(refusal).toBeGreaterThan(-1);
    expect(parser).toBeGreaterThan(refusal);
  });

  it('takes CORS and the cross-site check from the one set of rules', () => {
    expect(source).toMatch(/applyOriginRules\(app,/);
    expect(source).not.toMatch(/enableCors\(/);
  });
});
