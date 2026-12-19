import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { JwtModule } from '@nestjs/jwt';
import { PrismaModule } from '#/setup/prisma';
import { AuthModule } from '#/user/auth/auth.module';
import { ranchJwtOptions } from '#/user/auth/ranchJwtOptions';
import { UserSecretModule } from '#/user/secret/secret.module';
import { UserBrowserStateModule } from '#/user/browserState/browserState.module';
import { BridleApiKeyGuard } from '#/bridle/guards/bridleApiKey.guard';
import { IntegrationController } from './integration.controller';
import { IntegrationTool } from './integration.tool';
import { IntegrationInternalController } from './integration.internal.controller';
import { IntegrationExtensionController } from './integration.extension.controller';
import { IntegrationService } from './domain/integration.service';
import { IntegrationOwnerService } from './domain/integrationOwner.service';
import { IntegrationStartCheckService } from './domain/integrationStartCheck.service';
import { IIntegrationGateway } from './domain/integration.gateway';
import { IntegrationGateway } from './data/integration.gateway';
import { IntegrationMapper } from './data/integration.mapper';

@Module({
  imports: [
    PrismaModule,
    AuthModule,
    UserSecretModule,
    UserBrowserStateModule,
    JwtModule.registerAsync({
      imports: [ConfigModule],
      useFactory: (config: ConfigService) => ranchJwtOptions(config),
      inject: [ConfigService],
    }),
  ],
  controllers: [
    IntegrationController,
    IntegrationInternalController,
    IntegrationExtensionController,
  ],
  providers: [
    IntegrationMapper,
    IntegrationService,
    IntegrationOwnerService,
    IntegrationStartCheckService,
    IntegrationTool,
    BridleApiKeyGuard,
    {
      provide: IIntegrationGateway,
      useClass: IntegrationGateway,
    },
  ],
  exports: [IntegrationService, IIntegrationGateway],
})
export class IntegrationModule {}
