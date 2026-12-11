import type { AgentQuotaService } from './domain/agentQuota.service';

declare module '#app' {
  interface NuxtApp {
    $agentQuotaService: AgentQuotaService;
  }
}

export {};
