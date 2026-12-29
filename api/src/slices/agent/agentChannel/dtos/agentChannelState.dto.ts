import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  CHANNEL_STATES,
  type ChannelStateTypes,
} from '../domain/agentChannel.types';
import { AgentAnswersDto } from './agentAnswers.dto';

export class AgentChannelStateItemDto {
  @ApiProperty({ enum: ['telegram'] })
  type: 'telegram';

  @ApiProperty({
    enum: CHANNEL_STATES,
    description:
      'First match wins: refused (Telegram refuses the stored token), stopped (the agent is stopped or failed), waiting (the agent is starting, or the save or the disconnect is later than its last start), unchecked (Telegram could not be asked, or too many checks), connected.',
  })
  state: ChannelStateTypes;

  @ApiPropertyOptional({
    description:
      'The bot’s username as Telegram gives it now. Absent when Telegram was not asked or did not answer, and for a disconnected bot.',
  })
  botName?: string;
}

/** What `GET /agents/:id/channels/state` answers. */
export class AgentChannelStateDto {
  @ApiProperty({ type: [AgentChannelStateItemDto] })
  channels: AgentChannelStateItemDto[];

  @ApiPropertyOptional({
    description:
      'Comma-separated Telegram chat IDs treated as bot admins. Present for an Owner or Admin only, and with no bot connected too: the ids of the next connect.',
  })
  adminIds?: string;

  @ApiProperty({
    type: AgentAnswersDto,
    description:
      'Who the agent answers. For whoever manages the agent, and with no bot connected too.',
  })
  answers: AgentAnswersDto;
}
