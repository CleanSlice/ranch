import { errorWithCode } from '#agent/domain/agentLimit.types';
import { AgentsService } from '#api/data';
import type {
  AgentAnswersDto,
  AgentChannelStateDto,
  AgentChannelViewDto,
} from '#api/data/repositories/api/types.gen';
import { BaseGateway } from '#common/data/BaseGateway';
import { throwIfReadFailed } from '#common/data/readOrThrow';
import { unwrapEnvelope } from '#common/data/unwrapEnvelope';
import { IAgentChannelGateway } from '../domain/agentChannel.gateway';
import type {
  AnswerRule,
  IAgentAnswers,
  IAgentChannel,
  IAgentChannelInput,
  IAgentChannelState,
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

  fetchState(agentId: string): Promise<IAgentChannelState> {
    return this.execute(async () => {
      const res = await AgentsService.getAgentChannelState({ path: { id: agentId } });
      // Thrown, so that a read that failed is not a read that found nothing:
      // the row then says it could not check (RANCH-126).
      throwIfReadFailed(res, 'The state of the connections');
      return this.mapper.toState(unwrapEnvelope<AgentChannelStateDto>(res.data));
    });
  }

  setAnswers(agentId: string, rule: AnswerRule): Promise<IAgentAnswers> {
    return this.execute(async () => {
      const res = await AgentsService.setAgentAnswerRule({
        path: { id: agentId },
        body: { rule },
      });
      if (res.error !== undefined && res.error !== null) {
        const message = (res.error as { message?: unknown }).message;
        throw errorWithCode(
          typeof message === 'string' && message ? message : 'Save failed',
          res.error,
        );
      }
      return this.mapper.toAnswers(unwrapEnvelope<AgentAnswersDto>(res.data));
    });
  }
}
