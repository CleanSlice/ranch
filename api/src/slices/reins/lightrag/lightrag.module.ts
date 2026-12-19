import { Module } from '@nestjs/common';
import { PrismaModule } from '#/setup/prisma/prisma.module';
import { PrismaService } from '#/setup/prisma/prisma.service';
import { ConfigModule } from '../config/config.module';
import { IKnowledgeConfigGateway } from '../config/domain/knowledgeConfig.gateway';
import { ILightragClient } from './domain/lightrag.client';
import {
  LightragHttpClient,
  ILightragCallContext,
  LightragRequestConfig,
} from './data/lightragHttp.client';
import {
  poolsThatStillAnswer,
  routeLightragConfig,
} from './data/lightragRouting';

@Module({
  imports: [ConfigModule, PrismaModule],
  providers: [
    {
      provide: ILightragClient,
      inject: [IKnowledgeConfigGateway, PrismaService],
      useFactory: (cfg: IKnowledgeConfigGateway, prisma: PrismaService) => {
        const sharedPool = async (): Promise<LightragRequestConfig> => {
          const c = await cfg.resolve();
          return { url: c.url, apiKey: c.apiKey, enabled: c.enabled };
        };
        const routingRow = (knowledgeId: string) =>
          prisma.knowledge.findUnique({
            where: { id: knowledgeId },
            select: {
              migrationState: true,
              instanceState: true,
              instanceEndpoint: true,
            },
          });
        return new LightragHttpClient({
          resolveConfig: async (
            ctx?: ILightragCallContext,
          ): Promise<LightragRequestConfig> => {
            const shared = await sharedPool();
            if (!ctx) return shared;
            return routeLightragConfig(
              shared,
              await routingRow(ctx.knowledgeId),
              ctx,
            );
          },
          resolvePools: async (knowledgeId: string) =>
            poolsThatStillAnswer(
              await sharedPool(),
              await routingRow(knowledgeId),
            ),
        });
      },
    },
  ],
  exports: [ILightragClient],
})
export class LightragModule {}
