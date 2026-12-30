import { AgentsService } from '#api';
import { BaseGateway } from '#common/data/BaseGateway';
import { unwrapEnvelope } from '#common/data/unwrapEnvelope';
import { IAgentChannelGateway } from '../domain/agentChannel.gateway';
import {
  AgentChannelRefusal,
  type IAgentChannel,
  type IAgentChannelInput,
  type IAgentChannelState,
} from '../domain/agentChannel.types';
import { AgentChannelMapper } from './agentChannel.mapper';

interface IHeyApiResult {
  data?: unknown;
  error?: unknown;
  response?: { status?: number } | null;
}

/**
 * The generated client never throws: a refusal arrives as `{ error }`, the
 * response body, and a request that got no answer as an empty one. Unchecked,
 * a refused save reads as saved and a failed read as "nothing connected". The
 * API's sentence and its code travel as received; the status tells the window
 * that the agent is no longer this account's to manage (404).
 */
function throwIfRefused(res: IHeyApiResult): void {
  if (res.error === undefined || res.error === null) return;
  const body = (typeof res.error === 'object' ? res.error : {}) as {
    message?: unknown;
    code?: unknown;
  };
  throw new AgentChannelRefusal(
    typeof body.message === 'string' ? body.message : '',
    typeof body.code === 'string' && body.code ? body.code : null,
    res.response?.status ?? null,
  );
}

export class AgentChannelGateway
  extends BaseGateway
  implements IAgentChannelGateway
{
  private mapper = new AgentChannelMapper();

  fetchForAgent(agentId: string): Promise<IAgentChannel[]> {
    return this.execute(async () => {
      const res = await AgentsService.getAgentChannels({ path: { id: agentId } });
      throwIfRefused(res);
      return this.mapper.toList(unwrapEnvelope(res.data));
    });
  }

  setForAgent(
    agentId: string,
    channels: IAgentChannelInput[],
  ): Promise<IAgentChannel[]> {
    return this.execute(async () => {
      const res = await AgentsService.setAgentChannels({
        path: { id: agentId },
        body: { channels: this.mapper.toDtoList(channels) },
      });
      throwIfRefused(res);
      return this.mapper.toList(unwrapEnvelope(res.data));
    });
  }

  fetchState(agentId: string): Promise<IAgentChannelState> {
    return this.execute(async () => {
      const res = await AgentsService.getAgentChannelState({ path: { id: agentId } });
      throwIfRefused(res);
      return this.mapper.toState(unwrapEnvelope(res.data));
    });
  }
}
