import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsInt, IsOptional, Max, Min } from 'class-validator';

/** A day: longer than any session is left idle on purpose. */
const CLEANUP_IDLE_MINUTES_MAX = 24 * 60;

export class CleanupSessionsDto {
  @ApiPropertyOptional({
    description:
      'Sessions untouched for longer than this many minutes are marked expired. Default 30.',
    minimum: 1,
    maximum: CLEANUP_IDLE_MINUTES_MAX,
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(CLEANUP_IDLE_MINUTES_MAX)
  idleMinutes?: number;
}
