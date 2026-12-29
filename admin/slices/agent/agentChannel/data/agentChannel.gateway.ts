import { errorWithCode } from '#agent/domain/agentLimit.types';
import { AgentsService } from '#api/data';
import type {
  AgentChannelStateDto,
  AgentChannelViewDto,
} from '#api/data/repositories/api/types.gen';
import { BaseGateway } from '#common/data/BaseGateway';
import { unwrapEnvelope } from '#common/data/unwrapEnvelope';
import { IAgentChannelGateway } from '../domain/agentChannel.gateway';
import type {
  IAgentChannel,
  IAgentChannelInput,
} from '../domain/agentChannel.types';
import { AgentChannelMapper } from './agentChannel.mapper';

export class AgentChannelGateway
  extends BaseGateway
  implements IAgentChannelGateway
{
  private mapper = new AgentChannelMapper();

  fetchForAgent(agentId: string): Promise<IAgentChannel[]> {
    return this.execute(async () => {
      const res = await AgentsService.getAgentChannels({ path: { id: agentId } });
      // The generated client answers a failed request with `{ error }` rather
      // than throwing. Unchecked, "could not be read" became an empty list —
      // and the section list showed it as a count of 0 (CLEAN-228, FR-006).
      if (res.error !== undefined && res.error !== null) {
        const message = (res.error as { message?: string }).message;
        throw new Error(
          typeof message === 'string' && message ? message : 'Failed to load channels',
        );
      }
      const dto = unwrapEnvelope<AgentChannelViewDto[]>(res.data);
      return dto ? this.mapper.toList(dto) : [];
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
      // A refused save answers `{ code, message }` and stores nothing
      // (RANCH-126). Unchecked, the form drew what was typed as saved. The
      // sentence is the server's, as received; its code stays on the Error.
      if (res.error !== undefined && res.error !== null) {
        const message = (res.error as { message?: unknown }).message;
        throw errorWithCode(
          typeof message === 'string' && message ? message : 'Save failed',
          res.error,
        );
      }
      const dto = unwrapEnvelope<AgentChannelViewDto[]>(res.data);
      // On an empty envelope, fall back to the just-submitted channels so the
      // caller's optimistic view stays correct.
      return dto ? this.mapper.toList(dto) : this.mapper.toSubmittedViews(channels);
    });
  }

  async fetchAdminIds(agentId: string): Promise<string | undefined> {
    // Not thrown: the ids only prefill the Add form, which opens without
    // them when the read was refused or failed (RANCH-126).
    try {
      const res = await AgentsService.getAgentChannelState({ path: { id: agentId } });
      if (res.error !== undefined && res.error !== null) return undefined;
      return unwrapEnvelope<AgentChannelStateDto>(res.data)?.adminIds;
    } catch {
      return undefined;
    }
  }
}
