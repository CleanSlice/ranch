import type {
  IAgentQuotaData,
  IRoleOffer,
  ISetAgentQuotaInput,
} from './agentQuota.types';

export abstract class IAgentQuotaGateway {
  abstract get(userId: string): Promise<IAgentQuotaData>;
  abstract set(userId: string, input: ISetAgentQuotaInput): Promise<IAgentQuotaData>;
  abstract reset(userId: string): Promise<IAgentQuotaData>;
  abstract roleOffer(): Promise<IRoleOffer>;
  abstract setRoleQuota(input: ISetAgentQuotaInput): Promise<IRoleOffer>;
}
