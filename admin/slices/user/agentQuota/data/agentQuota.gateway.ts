import { UsersService } from '#api/data';
import { BaseGateway } from '#common/data/BaseGateway';
import { unwrapEnvelope } from '#common/data/unwrapEnvelope';
import { IAgentQuotaGateway } from '../domain/agentQuota.gateway';
import {
  AgentQuotaRefusal,
  type IAgentQuotaData,
  type IRoleOffer,
  type ISetAgentQuotaInput,
} from '../domain/agentQuota.types';
import { AgentQuotaMapper } from './agentQuota.mapper';

interface HeyApiResult {
  data?: unknown;
  error?: unknown;
  response?: { status?: number };
}

export class AgentQuotaGateway extends BaseGateway implements IAgentQuotaGateway {
  private mapper = new AgentQuotaMapper();

  get(userId: string): Promise<IAgentQuotaData> {
    return this.execute(async () => {
      const res = await UsersService.getUserAgentQuota({ path: { id: userId } });
      return this.read(res, 'Reading the agent quota', (raw) => this.mapper.toQuota(userId, raw));
    });
  }

  set(userId: string, input: ISetAgentQuotaInput): Promise<IAgentQuotaData> {
    return this.execute(async () => {
      const res = await UsersService.setUserAgentQuota({
        path: { id: userId },
        body: this.mapper.toSetDto(input),
      });
      return this.read(res, 'Saving the agent quota', (raw) => this.mapper.toQuota(userId, raw));
    });
  }

  reset(userId: string): Promise<IAgentQuotaData> {
    return this.execute(async () => {
      const res = await UsersService.resetUserAgentQuota({ path: { id: userId } });
      return this.read(res, 'Resetting the agent quota', (raw) => this.mapper.toQuota(userId, raw));
    });
  }

  roleOffer(): Promise<IRoleOffer> {
    return this.execute(async () => {
      const res = await UsersService.getRoleOffer();
      return this.read(res, 'Reading what Users get', (raw) => this.mapper.toRoleOffer(raw));
    });
  }

  setRoleQuota(input: ISetAgentQuotaInput): Promise<IRoleOffer> {
    return this.execute(async () => {
      const res = await UsersService.setRoleAgentQuota({ body: this.mapper.toSetDto(input) });
      return this.read(res, 'Saving the Users’ agent quota', (raw) => this.mapper.toRoleOffer(raw));
    });
  }

  /**
   * The entity, or the API's refusal in its own words. The hey-api client
   * never throws: a refusal arrives in `res.error`.
   */
  private read<T>(res: HeyApiResult, action: string, map: (raw: unknown) => T | null): T {
    const err = res.error;
    if (err !== undefined && err !== null) {
      const status = res.response?.status ?? null;
      const body = (typeof err === 'object' ? err : {}) as Record<string, unknown>;
      const code = typeof body.code === 'string' && body.code ? body.code : null;
      const message = Array.isArray(body.message)
        ? body.message.filter((m): m is string => typeof m === 'string').join(' ')
        : typeof body.message === 'string'
          ? body.message
          : '';
      if (message) throw new AgentQuotaRefusal(message, code, status);
      throw new AgentQuotaRefusal(
        status ? `${action} failed: HTTP ${status}` : `${action} failed: could not reach the API.`,
        code,
        status,
      );
    }
    const entity = map(unwrapEnvelope(res.data));
    if (!entity) throw new AgentQuotaRefusal(`${action} returned no data`, null, null);
    return entity;
  }
}
