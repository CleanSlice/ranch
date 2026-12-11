import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsDateString, IsOptional, IsString } from 'class-validator';
import { IDENTITY_FILES } from '../domain/identityFiles';

/** One of an agent's identity files as the person may see it (RANCH-71). */
export class IdentityFileDto {
  @ApiProperty({ enum: IDENTITY_FILES })
  name!: string;

  @ApiProperty({
    description:
      'The text without its administrators’ blocks (`<!-- admin-only -->`), which a save keeps as they are. Empty when the agent has no such file yet.',
  })
  content!: string;

  @ApiProperty({
    type: String,
    format: 'date-time',
    nullable: true,
    description: 'When the stored file last changed; null when there is none.',
  })
  updatedAt!: string | null;

  @ApiProperty({
    type: Number,
    nullable: true,
    description:
      'Characters the whole file may hold (agent.config.json memory.limits; runtime defaults where unset); null when none applies.',
  })
  limit!: number | null;

  @ApiProperty({
    description:
      'Characters the administrators’ blocks take of that limit: the person’s text has `limit - reserved` (less the blank line between).',
  })
  reserved!: number;
}

export class SaveIdentityFileDto {
  @ApiProperty({ description: 'The person’s text, the whole of it.' })
  @IsString()
  content!: string;

  @ApiPropertyOptional({
    format: 'date-time',
    description:
      'Refuse with 412 when the stored file changed after this instant (the `updatedAt` the editor loaded).',
  })
  @IsOptional()
  @IsDateString()
  ifUnmodifiedSince?: string;
}
