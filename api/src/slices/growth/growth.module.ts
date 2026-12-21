import { Module } from '@nestjs/common';
import { SettingModule } from '#/setting/setting.module';
import { GrowthGateway } from './data/growth.gateway';
import { GrowthSourcesGateway } from './data/growthSources.gateway';
import {
  GrowthCollectorService,
  GrowthService,
  GrowthSettings,
  IGrowthGateway,
  IGrowthSourceGateway,
} from './domain';
import { GrowthController } from './growth.controller';
import { GrowthTool } from './growth.tool';

// The Growth page (RANCH-89, spec 051): the stars goal and weekly plan, the
// nightly collection from GitHub, the site's analytics and npm, and the
// activities logged to grow. Settings (repository, tokens, hosts) are read
// through the setting slice; PrismaService comes from the global PrismaModule
// and the guards' dependencies from the global AuthModule.
@Module({
  imports: [SettingModule],
  controllers: [GrowthController],
  providers: [
    { provide: IGrowthGateway, useClass: GrowthGateway },
    { provide: IGrowthSourceGateway, useClass: GrowthSourcesGateway },
    GrowthSettings,
    GrowthCollectorService,
    GrowthService,
    // MCP tools: get_growth and log_growth_activity.
    GrowthTool,
  ],
})
export class GrowthModule {}
