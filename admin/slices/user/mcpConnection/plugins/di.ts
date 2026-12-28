import { McpConnectionGateway } from '../data/mcpConnection.gateway';
import { McpConnectionService } from '../domain/mcpConnection.service';

/**
 * Composition root for the mcpConnection slice. Provides `$mcpConnectionService`.
 */
export default defineNuxtPlugin({
  name: 'mcp-connection-di',
  setup() {
    const service = new McpConnectionService(new McpConnectionGateway());
    return {
      provide: {
        mcpConnectionService: service,
      },
    };
  },
});
