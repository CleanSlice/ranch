import { AgentQuotaGateway } from '../data/agentQuota.gateway';
import { AgentQuotaService } from '../domain/agentQuota.service';

/**
 * Composition root for the agentQuota slice. Provides `$agentQuotaService`.
 */
export default defineNuxtPlugin({
  name: 'agent-quota-di',
  setup() {
    const service = new AgentQuotaService(new AgentQuotaGateway());
    return {
      provide: {
        agentQuotaService: service,
      },
    };
  },
});
