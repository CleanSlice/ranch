import { Module } from '@nestjs/common';
import { SettingModule } from '#/setting/setting.module';
import { McpConnectionController } from './mcpConnection.controller';
import { McpConnectionTool } from './mcpConnection.tool';
import { IMcpConnectionGateway } from './domain/mcpConnection.gateway';
import { McpConnectionService } from './domain/mcpConnection.service';
import { McpConnectionGateway } from './data/mcpConnection.gateway';
import { ClientSignInController } from './signIn/clientSignIn.controller';
import { ClientSignInService } from './signIn/clientSignIn.service';
import { SIGN_IN_HINT } from './domain/clientKeyLimits';

/**
 * A person's own MCP clients (RANCH-121). Settings come in for the API's
 * public address, which the connect page shows. The service is exported for
 * `JwtAuthGuard`, which finds it through the module graph when a client key
 * arrives on the tool server's endpoints.
 */
@Module({
  imports: [SettingModule],
  controllers: [McpConnectionController, ClientSignInController],
  providers: [
    McpConnectionService,
    { provide: IMcpConnectionGateway, useClass: McpConnectionGateway },
    McpConnectionTool,
    // Browser sign-in (RANCH-123); the guard reads its 401 hint.
    ClientSignInService,
    { provide: SIGN_IN_HINT, useExisting: ClientSignInService },
  ],
  exports: [McpConnectionService, ClientSignInService],
})
export class McpConnectionModule {}
