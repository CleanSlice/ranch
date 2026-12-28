import { Module } from '@nestjs/common';
import { SettingModule } from '#/setting/setting.module';
import { McpConnectionController } from './mcpConnection.controller';
import { McpConnectionTool } from './mcpConnection.tool';
import { IMcpConnectionGateway } from './domain/mcpConnection.gateway';
import { McpConnectionService } from './domain/mcpConnection.service';
import { McpConnectionGateway } from './data/mcpConnection.gateway';

/**
 * A person's own MCP clients (RANCH-121). Settings come in for the API's
 * public address, which the connect page shows. The service is exported for
 * `JwtAuthGuard`, which finds it through the module graph when a client key
 * arrives on the tool server's endpoints.
 */
@Module({
  imports: [SettingModule],
  controllers: [McpConnectionController],
  providers: [
    McpConnectionService,
    { provide: IMcpConnectionGateway, useClass: McpConnectionGateway },
    McpConnectionTool,
  ],
  exports: [McpConnectionService],
})
export class McpConnectionModule {}
