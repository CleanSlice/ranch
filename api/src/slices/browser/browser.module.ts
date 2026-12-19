import { Module, forwardRef } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { JwtModule } from '@nestjs/jwt';
import { BrowserController } from './browser.controller';
import { BrowserInternalController } from './browser.internal.controller';
import { BrowserExtensionController } from './browser.extension.controller';
import { BrowserTool } from './browser.tool';
import { IBrowserGateway } from './domain';
import {
  BrowserGateway,
  BrowserMapper,
  BrowserlessClient,
  BrowserWarmerService,
} from './data';
import { PrismaModule } from '#/setup/prisma';
import { AuthModule } from '../user/auth/auth.module';
import { ranchJwtOptions } from '../user/auth/ranchJwtOptions';
import { BridleApiKeyGuard } from '../bridle/guards/bridleApiKey.guard';
import { FileModule } from '#/agent/file/file.module';
import { BridleModule } from '#/bridle/bridle.module';

/**
 * Browser module — owns browser-pool session lifecycle.
 *
 * - REST surface at /browser/sessions (consumed by the admin UI)
 * - MCP tools `browser_session_*` (consumed by agent runtimes)
 * - Profile filesystem path namespaced by userId — see BrowserlessClient
 *
 * The module imports JwtModule with the same secret and algorithm as the
 * platform JWT so VNC URLs can be signed and later validated by the
 * browser-pool sidecar without a round-trip to ranch-api.
 */
@Module({
  imports: [
    ConfigModule,
    PrismaModule,
    AuthModule,
    FileModule,
    // The extension's import tells the running agent to pull the file
    // (CLEAN-243). forwardRef: BridleModule reaches FileModule too.
    forwardRef(() => BridleModule),
    JwtModule.registerAsync({
      imports: [ConfigModule],
      useFactory: (config: ConfigService) => ranchJwtOptions(config),
      inject: [ConfigService],
    }),
  ],
  providers: [
    { provide: IBrowserGateway, useClass: BrowserGateway },
    BrowserMapper,
    BrowserlessClient,
    BrowserWarmerService,
    BrowserTool,
    BridleApiKeyGuard,
  ],
  controllers: [
    BrowserController,
    BrowserInternalController,
    BrowserExtensionController,
  ],
  exports: [IBrowserGateway],
})
export class BrowserModule {}
