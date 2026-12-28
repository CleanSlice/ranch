import type { McpConnectionService } from './domain/mcpConnection.service';

declare module '#app' {
  interface NuxtApp {
    $mcpConnectionService: McpConnectionService;
  }
}

export {};
