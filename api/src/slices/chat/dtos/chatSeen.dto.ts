import { ApiProperty } from '@nestjs/swagger';
import { IsString, MaxLength, MinLength } from 'class-validator';

/** "I have this agent's chat on screen" (CLEAN-285). */
export class ChatSeenDto {
  @ApiProperty({
    description:
      'The agent whose current conversation with the caller is on screen.',
  })
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  agentId!: string;
}
