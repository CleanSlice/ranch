import { HttpAdapterHost, NestFactory, Reflector } from '@nestjs/core';
import { Logger, ValidationPipe } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import * as fs from 'fs';

import { json, urlencoded, type Request } from 'express';
import type { NestExpressApplication } from '@nestjs/platform-express';
import * as cookieParser from 'cookie-parser';

import { AppModule } from './app.module';
import { ErrorHandlingInterceptor } from './slices/setup/error/error-handling.interceptor';
import { ResponseInterceptor } from './slices/setup/error/response.interceptor';
import { trustLoadBalancer } from './slices/setup/proxy/trust-proxy';
import {
  SentryExceptionFilter,
  captureProcessError,
  initSentry,
} from './slices/setup/sentry';
import {
  SigningSecretRefusal,
  resolveSigningSecret,
  type ISigningSecret,
} from './slices/setup/startChecks/signingSecret';
import { StartReportService } from './slices/setup/startChecks/startReport.service';
import { IAgentGateway } from '#/agent/agent/domain';
import { originAllowed } from '#/agent/agent/domain/origin';

// Error tracking (CLEAN-218). On only in a built image with SENTRY_DSN set;
// everywhere else this returns at once and the SDK is never loaded.
initSentry();

// Bun exits the process on unhandled rejection/exception by default. The
// @kubernetes/client-node Watch (KubePodGateway) leaks a DOMException
// TimeoutError after the ~5min server-side watch timeout, which is what
// has been crash-looping the api pod every ~6 minutes in prod. Swallow
// these globally so the watch reconnect logic in pod.gateway.ts has a
// chance to take over instead of bringing the whole API down.
process.on('unhandledRejection', (reason) => {
  console.error(
    '[unhandledRejection]',
    reason instanceof Error ? (reason.stack ?? reason) : reason,
  );
  captureProcessError(reason, 'unhandledRejection');
});
process.on('uncaughtException', (err) => {
  console.error('[uncaughtException]', err.stack ?? err);
  captureProcessError(err, 'uncaughtException');
});

/**
 * The signing secret this start runs on, or the end of the start (RANCH-79).
 *
 * A released build with no `JWT_SECRET`, a blank one or one printed in the
 * repository stops here, before the module graph is built, so the operator
 * reads one line that names the setting and says how to make one, and not a
 * stack trace from the container. A run from source goes on with the
 * development value. `process.env` already holds what the env file gave:
 * `ConfigModule.forRoot` read it when `AppModule` was imported.
 */
function signingSecretOrExit(): ISigningSecret {
  try {
    return resolveSigningSecret(process.env);
  } catch (err) {
    if (!(err instanceof SigningSecretRefusal)) throw err;
    console.error(`Ranch API did not start: ${err.message}`);
    process.exit(1);
  }
}

async function bootstrap() {
  const signing = signingSecretOrExit();
  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  // Behind the load balancer, read the client address from X-Forwarded-For
  // so per-IP limits count real clients, not the balancer (CLEAN-201).
  trustLoadBalancer(app);

  // Express defaults to a ~100KB json body — smaller than the 1 MiB file
  // cap in the file gateways, so large SOUL.md saves died with 413 before
  // ever reaching the size check (CLEAN-56). 2mb leaves headroom over the
  // gateway cap, which stays the real limit.
  app.use(json({ limit: '2mb' }));
  app.use(urlencoded({ extended: true, limit: '2mb' }));
  // The console session cookie (`ranch_session`, Path=/auth) is read only by
  // /auth/refresh and /auth/logout (CLEAN-72).
  app.use(cookieParser());

  // Reports a failed request, then answers exactly as Nest would have. A
  // filter, because guards and pipes throw before any interceptor runs.
  app.useGlobalFilters(
    new SentryExceptionFilter(app.get(HttpAdapterHost).httpAdapter),
  );

  app.useGlobalInterceptors(new ErrorHandlingInterceptor());

  app.useGlobalPipes(
    new ValidationPipe({
      transform: true,
      whitelist: true,
      forbidNonWhitelisted: false,
    }),
  );

  app.useGlobalInterceptors(new ResponseInterceptor(app.get(Reflector)));

  // CORS is resolved per-request so the public Bridle widget routes
  // (`/api/agent/:agentId/...`) honour the SAME `allowedOrigins` the operator
  // configures on the agent in the Access block of its Overview — the exact list the
  // /ws/client handshake already enforces (see bridleClientWs.handler.ts).
  // Without this, the widget's socket connects (WS reads allowedOrigins) but
  // its HTTP transcript/message calls fall back to the static CORS_ORIGIN
  // allowlist, which can never include arbitrary customer shop domains.
  //
  // Resolution order for a request carrying an `Origin`:
  //   1. Origin in the static CORS_ORIGIN allowlist (dashboard, admin) → allow.
  //   2. Path is `/api/agent/:agentId/...` and Origin is in that agent's
  //      `allowedOrigins` → allow (reflects the operator's per-agent config).
  //   3. Otherwise → no CORS headers, browser blocks.
  // Requests without an Origin header (curl, server-to-server, same-origin)
  // are always allowed — CORS only governs browsers.
  const staticOrigins =
    process.env.CORS_ORIGIN?.split(',')
      .map((o) => o.trim())
      .filter(Boolean) ?? [];

  if (staticOrigins.length === 0) {
    // No allowlist configured (local dev): reflect any origin.
    app.enableCors({ origin: true, credentials: true });
  } else {
    const agentGateway = app.get(IAgentGateway, { strict: false });
    const agentRoute = /^\/api\/agent\/([^/?#]+)/;
    // Short-TTL cache so transcript polling + preflight don't hammer the DB.
    // 30s is well under any realistic origin-edit-to-retry interval.
    const ALLOWED_TTL_MS = 30_000;
    const allowedCache = new Map<string, { origins: string[]; exp: number }>();

    const agentAllowsOrigin = async (
      agentId: string,
      origin: string,
    ): Promise<boolean> => {
      const cached = allowedCache.get(agentId);
      const now = Date.now();
      if (cached && cached.exp > now) {
        return originAllowed(cached.origins, origin);
      }
      const agent = await agentGateway.findById(agentId).catch(() => null);
      const origins = agent?.allowedOrigins ?? [];
      allowedCache.set(agentId, { origins, exp: now + ALLOWED_TTL_MS });
      return originAllowed(origins, origin);
    };

    app.enableCors(
      (req: Request, cb: (err: Error | null, options: object) => void) => {
        const resolve = (allow: boolean) =>
          cb(null, { origin: allow, credentials: true });
        const origin = req.headers.origin;
        if (!origin) return resolve(true);
        if (staticOrigins.includes(origin)) return resolve(true);

        const match = agentRoute.exec(req.url ?? '');
        if (!match) return resolve(false);
        const agentId = decodeURIComponent(match[1]);
        agentAllowsOrigin(agentId, origin)
          .then(resolve)
          .catch(() => resolve(false));
      },
    );
  }

  const config = new DocumentBuilder()
    .setTitle('Ranch API')
    .setDescription('Agent Deployment Platform API')
    .setVersion('1.0')
    .addBearerAuth(
      {
        description: 'JWT Bearer token',
        name: 'Authorization',
        bearerFormat: 'Bearer',
        scheme: 'Bearer',
        type: 'http',
        in: 'Header',
      },
      'defaultBearerAuth',
    )
    .build();

  const document = SwaggerModule.createDocument(app, config);
  fs.writeFileSync('swagger-spec.json', JSON.stringify(document));
  SwaggerModule.setup('api', app, document);

  // What the signing secret has to say, once: the development value of a run
  // from source, or a private secret that is short. Neither stops a start;
  // the short one is also a line of the start report.
  const startLog = new Logger('Bootstrap');
  for (const warning of signing.warnings) startLog.warn(warning);
  const startReport = app.get(StartReportService);
  if (signing.short) startReport.add('short_signing_secret', 'JWT_SECRET');

  const port = process.env.PORT || 3000;
  await app.listen(port);
  // After `listen`: every module's start hooks have run, so every slice that
  // reports at start has added its lines.
  startReport.logAtStart();

  console.log(`Ranch API running on: http://localhost:${port}`);
  console.log(`Swagger UI: http://localhost:${port}/api`);
}

bootstrap();
