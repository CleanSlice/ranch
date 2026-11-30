import { ApiProperty } from '@nestjs/swagger';

/** What one agent is doing in the caller's own conversation with it (CLEAN-285). */
export class AgentActivityDto {
  @ApiProperty()
  agentId!: string;

  @ApiProperty({
    description:
      'waiting | analysing | writing | new_reply | unfinished. A console ' +
      'shows a kind it does not know as general work.',
  })
  kind!: string;

  @ApiProperty({ description: 'When this state began, ISO 8601.' })
  since!: string;
}

export class ActivitySnapshotDto {
  @ApiProperty({
    type: [AgentActivityDto],
    description:
      'Only agents the caller reaches, and only those with something to ' +
      'report. An idle fleet answers with an empty list.',
  })
  agents!: AgentActivityDto[];

  @ApiProperty({ description: 'The server clock of this answer, ISO 8601.' })
  at!: string;
}
