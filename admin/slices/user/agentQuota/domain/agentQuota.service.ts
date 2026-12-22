import type { IAgentQuotaGateway } from './agentQuota.gateway';
import type {
  IAgentQuotaData,
  IRoleOffer,
  ISetAgentQuotaInput,
} from './agentQuota.types';

export class AgentQuotaService {
  constructor(private gateway: IAgentQuotaGateway) {}

  get(userId: string): Promise<IAgentQuotaData> {
    return this.gateway.get(userId);
  }

  set(userId: string, input: ISetAgentQuotaInput): Promise<IAgentQuotaData> {
    return this.gateway.set(userId, input);
  }

  reset(userId: string): Promise<IAgentQuotaData> {
    return this.gateway.reset(userId);
  }

  roleOffer(): Promise<IRoleOffer> {
    return this.gateway.roleOffer();
  }

  setRoleQuota(input: ISetAgentQuotaInput): Promise<IRoleOffer> {
    return this.gateway.setRoleQuota(input);
  }
}
