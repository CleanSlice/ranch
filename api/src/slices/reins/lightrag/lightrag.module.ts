import { Module } from '@nestjs/common';
import { PrismaModule } from '#/setup/prisma/prisma.module';
import { PrismaService } from '#/setup/prisma/prisma.service';
import { OutsideAddressService } from '#/setup/outsideAddress';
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
      inject: [IKnowledgeConfigGateway, PrismaService, OutsideAddressService],
      useFactory: (
        cfg: IKnowledgeConfigGateway,
        prisma: PrismaService,
        outside: OutsideAddressService,
      ) => {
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
          // The page of a url source goes through the outside-address
          // rule; the calls to the knowledge index keep the plain fetch
          // (its address is an Owner-only setting).
          outsideFetch: outside.fetch,
          announced: (source, url) => outside.announced(source, url),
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
