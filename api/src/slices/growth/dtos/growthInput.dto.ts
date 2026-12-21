import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';
import {
  GROWTH_CHANNELS,
  GROWTH_PERIODS,
  type GrowthChannel,
  type GrowthPeriod,
} from '../domain/growth.types';
import {
  ACTIVITY_NOTE_MAX,
  LINK_MAX,
  NOTE_MAX,
} from '../domain/growth.service';

// What the Growth routes accept (contracts/api.md). The shapes are checked
// here; the rules that need the calendar (a Monday, end after start, a known
// zone) are checked once, in GrowthService, for the console and the chat alike.

const DATE = /^\d{4}-\d{2}-\d{2}$/;

export class GrowthQueryDto {
  @ApiPropertyOptional({ enum: GROWTH_PERIODS, default: 'goal' })
  @IsOptional()
  @IsIn(GROWTH_PERIODS)
  period?: GrowthPeriod;
}

export class GrowthGoalDto {
  @ApiProperty({ example: '2026-12-01' })
  @Matches(DATE)
  startDate!: string;

  @ApiProperty({ example: '2027-02-28' })
  @Matches(DATE)
  endDate!: string;

  @ApiProperty({ minimum: 1, example: 1000 })
  @IsInt()
  @Min(1)
  target!: number;

  @ApiProperty({ example: 'Europe/Kyiv' })
  @IsString()
  @MaxLength(64)
  timeZone!: string;
}

export class GrowthWeekPatchDto {
  @ApiPropertyOptional({
    type: Number,
    nullable: true,
    minimum: 0,
    description: 'Cumulative; null clears it.',
  })
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsInt()
  @Min(0)
  plan?: number | null;

  @ApiPropertyOptional({ type: String, nullable: true, maxLength: NOTE_MAX })
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsString()
  @MaxLength(NOTE_MAX)
  note?: string | null;
}

export class GrowthActivityInputDto {
  @ApiProperty({ example: '2026-12-21' })
  @Matches(DATE)
  date!: string;

  @ApiProperty({ enum: GROWTH_CHANNELS, enumName: 'GrowthChannel' })
  @IsIn(GROWTH_CHANNELS)
  channel!: GrowthChannel;

  @ApiPropertyOptional({ type: String, nullable: true, maxLength: LINK_MAX })
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsString()
  @MaxLength(LINK_MAX)
  link?: string | null;

  @ApiPropertyOptional({ maxLength: ACTIVITY_NOTE_MAX })
  @IsOptional()
  @IsString()
  @MaxLength(ACTIVITY_NOTE_MAX)
  note?: string;
}

export class GrowthActivityPatchDto {
  @ApiPropertyOptional({ example: '2026-12-21' })
  @IsOptional()
  @Matches(DATE)
  date?: string;

  @ApiPropertyOptional({ enum: GROWTH_CHANNELS, enumName: 'GrowthChannel' })
  @IsOptional()
  @IsIn(GROWTH_CHANNELS)
  channel?: GrowthChannel;

  @ApiPropertyOptional({ type: String, nullable: true, maxLength: LINK_MAX })
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsString()
  @MaxLength(LINK_MAX)
  link?: string | null;

  @ApiPropertyOptional({ maxLength: ACTIVITY_NOTE_MAX })
  @IsOptional()
  @IsString()
  @MaxLength(ACTIVITY_NOTE_MAX)
  note?: string;
}

export class GrowthCollectDto {
  @ApiProperty({ type: Boolean, description: 'A collection is running now.' })
  collecting!: boolean;
}
