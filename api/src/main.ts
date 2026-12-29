import { HttpAdapterHost, NestFactory, Reflector } from '@nestjs/core';
import { Logger, ValidationPipe } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import * as fs from 'fs';

import { json, urlencoded } from 'express';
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
import {
  SealedStateRefusal,
  errorKind,
  type ISealedStateOutcome,
} from './slices/setup/startChecks/sealedState.service';
import { sealedStateAtStart } from './slices/setup/startChecks/sealedState.store';
import { SecretsKeyRefusal } from './slices/setup/prisma/secretColumns/secretsKey';
import {
  applyOriginRules,
  refuseFormBodies,
  FORM_BODY_ROUTE,
} from './slices/setup/origin/crossSiteWrite';
import { IAgentGateway } from '#/agent/agent/domain';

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

/**
 * Whether the stored secrets are sealed, settled before the module graph is
 * built (RANCH-79): nothing has read or written the database yet, so a
 * wrong key is refused with the database untouched, and a first start with
 * a key has sealed every stored secret before a gateway reads one.
 *
 * It ends the start, with one line that names the setting, when
 * `RANCH_SECRETS_KEY` is not a key, is a printed value in a released
 * build, is missing on a sealed database, or is not the key of this
 * database. With a key set, an error of the database ends it too: a sealing
 * pass that could not finish must not be followed by an API that serves.
 * With no key, on a database that was never sealed, nothing here stops a
 * start: what could not be checked is a warning.
 */
async function sealedStateOrExit(): Promise<ISealedStateOutcome> {
  try {
    return await sealedStateAtStart(process.env);
  } catch (err) {
    const said =
      err instanceof SealedStateRefusal || err instanceof SecretsKeyRefusal
        ? err.message
        : `the stored secrets could not be checked or sealed (${errorKind(err)}). Nothing is served on a database in that state; start again when it can be reached.`;
    console.error(`Ranch API did not start: ${said}`);
    process.exit(1);
  }
}

async function bootstrap() {
  const signing = signingSecretOrExit();
  const sealedState = await sealedStateOrExit();
  // `bodyParser: false`: Nest would otherwise register its own JSON and
  // form parsers. The JSON one is registered below with its limit; a form
  // parser is not wanted on any route (RANCH-79, see refuseFormBodies).
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    bodyParser: false,
  });
  // Behind the load balancer, read the client address from X-Forwarded-For
  // so per-IP limits count real clients, not the balancer (CLEAN-201).
  trustLoadBalancer(app);

  // No form-encoded body is read on any route, and one that arrives is told
  // so before anything parses it (RANCH-79): a form is what a page on
  // another site can make a browser send.
  app.use(refuseFormBodies());
  // The one form body that is read: an MCP client's exchange of a sign-in
  // code (RANCH-123, see FORM_BODY_ROUTE). A few short fields, so 8kb.
  app.use(FORM_BODY_ROUTE, urlencoded({ extended: false, limit: '8kb' }));
  // Express defaults to a ~100KB json body — smaller than the 1 MiB file
  // cap in the file gateways, so large SOUL.md saves died with 413 before
  // ever reaching the size check (CLEAN-56). 2mb leaves headroom over the
  // gateway cap, which stays the real limit.
  app.use(json({ limit: '2mb' }));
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

  // Which origins may call the API, decided per request and in one place for
  // CORS (who may read an answer) and for the cross-site check (who may
  // write from another site, RANCH-79): the static `CORS_ORIGIN` list for
  // the consoles, and for the widget's routes `/api/agent/:agentId/...` the
  // origins the operator set on that agent, the list the chat socket's
  // handshake already enforces. With no list configured (local development)
  // every origin is reflected and nothing is checked. The rules and who
  // passes them are written in slices/setup/origin/crossSiteWrite.ts.
  applyOriginRules(app, {
    corsOrigin: process.env.CORS_ORIGIN,
    agents: app.get(IAgentGateway, { strict: false }),
  });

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
  // What the sealed-state check found before the application was built:
  // which kinds of secret are stored readable when no key is set, by kind
  // and name, a line for each column at most.
  for (const warning of sealedState.warnings) startLog.warn(warning);
  for (const note of sealedState.notes) startLog.log(note);
  for (const line of sealedState.lines) startReport.add(line.kind, line.name);

  const port = process.env.PORT || 3000;
  await app.listen(port);
  // After `listen`: every module's start hooks have run, so every slice that
  // reports at start has added its lines.
  startReport.logAtStart();

  console.log(`Ranch API running on: http://localhost:${port}`);
  console.log(`Swagger UI: http://localhost:${port}/api`);
}

bootstrap();
