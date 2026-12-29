import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsIn,
  IsObject,
  IsOptional,
  IsString,
  ValidateNested,
} from 'class-validator';
import {
  CHANNEL_REFUSAL_CODES,
  type ChannelRefusalCodeTypes,
} from '../domain/channelCheck.service';

/**
 * The bot's name is not part of a save (RANCH-126): it is the username
 * Telegram gives when the token is checked. A `botName` an older client
 * still sends is dropped by the validation pipe, not refused.
 */
export class TelegramChannelConfigDto {
  @ApiPropertyOptional({
    description:
      'Telegram bot HTTP API token (issued by @BotFather). Write-only (CLEAN-275): omitted or empty keeps the stored token; a channel with none stored needs one. A new token is checked with Telegram before it is saved.',
  })
  @IsOptional()
  @IsString()
  botToken?: string;

  @ApiPropertyOptional({
    description:
      'Telegram chat ids the runtime treats as bot admins: digits, a minus, commas and spaces, stored with one comma between ids. Omitted keeps the stored ids, an empty string clears them. Set by an Owner or Admin only: from anybody else the field is dropped.',
  })
  @IsOptional()
  @IsString()
  adminIds?: string;
}

export class AgentChannelDto {
  @ApiProperty({
    enum: ['telegram'],
    description:
      'Channel type. Discriminator — config shape depends on this. v1 only telegram.',
  })
  @IsString()
  @IsIn(['telegram'])
  type: 'telegram';

  @ApiProperty({ type: TelegramChannelConfigDto })
  @IsObject()
  @ValidateNested()
  @Type(() => TelegramChannelConfigDto)
  config: TelegramChannelConfigDto;
}

/** The Telegram config as an answer carries it: never the token. */
export class TelegramChannelConfigViewDto {
  @ApiProperty({
    description:
      'Whether a bot token is stored. The token itself is write-only, for everybody (CLEAN-275).',
  })
  botTokenSet: boolean;

  @ApiPropertyOptional({
    description:
      'The bot’s username without @, as Telegram gave it at the last save.',
  })
  botName?: string;

  @ApiPropertyOptional({
    description:
      'Comma-separated Telegram chat IDs treated as bot admins by the runtime. Present for an Owner or Admin only.',
  })
  adminIds?: string;
}

/** A channel as `GET`/`PUT /agents/:id/channels` answer it. */
export class AgentChannelViewDto {
  @ApiProperty({ enum: ['telegram'] })
  type: 'telegram';

  @ApiProperty({ type: TelegramChannelConfigViewDto })
  config: TelegramChannelConfigViewDto;
}

export class SetAgentChannelsDto {
  @ApiProperty({
    type: [AgentChannelDto],
    description:
      'Replace the full set of channels. Pass [] to clear all channels.',
  })
  @IsArray()
  @ArrayMaxSize(8)
  @ValidateNested({ each: true })
  @Type(() => AgentChannelDto)
  channels: AgentChannelDto[];
}

/** Why a save was refused. Nothing was stored. */
export class ChannelRefusalDto {
  @ApiProperty({ enum: CHANNEL_REFUSAL_CODES })
  code: ChannelRefusalCodeTypes;

  @ApiProperty({
    description: 'A plain sentence. It never contains the token.',
  })
  message: string;

  @ApiPropertyOptional({
    description:
      'With RATE_LIMITED: whole seconds to wait, as in the Retry-After header.',
  })
  retryAfterSec?: number;
}
