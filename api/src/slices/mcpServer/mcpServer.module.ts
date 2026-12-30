import { Module } from '@nestjs/common';
import { McpServerController } from './mcpServer.controller';
import { McpServerTool } from './mcpServer.tool';
import { RanchToolsTool } from './ranchTools.tool';
import { McpProbeTool } from './mcpProbe.tool';
import { IMcpServerGateway } from './domain/mcpServer.gateway';
import { McpServerSeeder } from './domain/mcpServer.seeder';
import { AgentMcpResolver } from './domain/agentMcpResolver.service';
import { McpProbeService } from './domain/mcpProbe.service';
import { McpServerService } from './domain/mcpServer.service';
import { McpServerStartCheckService } from './domain/mcpServerStartCheck.service';
import { IMcpProbeConnector } from './domain/mcpProbe.types';
import { McpServerGateway } from './data/mcpServer.gateway';
import { McpServerMapper } from './data/mcpServer.mapper';
import { McpProbeConnector } from './data/mcpProbe.connector';
import { AuthModule } from '#/user/auth/auth.module';
import { TemplateModule } from '#/agent/template/template.module';
import { SettingModule } from '#/setting/setting.module';
import { HiddenToolsService } from './domain/hiddenTools';

@Module({
  // Templates come in for AgentMcpResolver, which answers which servers an
  // agent gets; settings for the list of tools hidden from agents. Neither
  // imports this module back, so the extra edges add no cycle.
  imports: [AuthModule, TemplateModule, SettingModule],
  controllers: [McpServerController],
  providers: [
    McpServerMapper,
    McpServerSeeder,
    // What a switched-off built-in left behind when its row was retired
    // (RANCH-120): a policy on the tool catalogue, over one setting.
    HiddenToolsService,
    // The write path of a registered server: the route, the tools and a
    // template install all go through it (RANCH-79).
    McpServerService,
    // Names to the Owner, at start, the rows the address rule would refuse.
    McpServerStartCheckService,
    AgentMcpResolver,
    // The chat-side mirror of McpServerController (CLEAN-109). start_mcp_oauth
    // lives in oauth/mcpOauth.tool.ts, because McpOauthModule imports this one.
    McpServerTool,
    RanchToolsTool,
    // probe_mcp_server (CLEAN-78): the look-before-you-register step. The
    // connector is the SDK half, behind an interface so the service's
    // decisions are tested without a socket.
    McpProbeService,
    McpProbeTool,
    { provide: IMcpProbeConnector, useClass: McpProbeConnector },
    {
      provide: IMcpServerGateway,
      useClass: McpServerGateway,
    },
  ],
  exports: [
    IMcpServerGateway,
    AgentMcpResolver,
    McpServerService,
    HiddenToolsService,
  ],
})
export class McpServerModule {}
