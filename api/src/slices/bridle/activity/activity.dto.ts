import { ApiProperty } from '@nestjs/swagger';

/** What one agent is doing in the caller's own conversation with it (CLEAN-285). */
export class AgentActivityDto {
  @ApiProperty()
  agentId!: string;

  @ApiProperty({
    description:
      'waiting | analysing | writing | asking | new_reply | unfinished. A ' +
      'console ' +
      'shows a kind it does not know as general work.',
  })
  kind!: string;

  @ApiProperty({ description: 'When this state began, ISO 8601.' })
  since!: string;
}

/** One question from an agent to another, as far as the caller may see it (RANCH-3). */
export class AgentExchangeDto {
  @ApiProperty()
  id!: string;

  @ApiProperty({ description: 'The asking agent.' })
  from!: string;

  @ApiProperty({
    type: String,
    nullable: true,
    description:
      'The asked agent; null where it is outside this installation or the ' +
      'caller does not reach it.',
  })
  to!: string | null;

  @ApiProperty({
    description:
      'open | answered | refused | failed | closed. A snapshot lists open ' +
      'ones only.',
  })
  status!: string;

  @ApiProperty({
    description:
      'True when it was asked in the caller own conversation. False for ' +
      'an Owner or Admin who manages both agents: the fact, and nothing ' +
      'of whose conversation it is.',
  })
  own!: boolean;
}

export class ActivitySnapshotDto {
  @ApiProperty({
    type: [AgentActivityDto],
    description:
      'Only agents the caller reaches, and only those with something to ' +
      'report. An idle fleet answers with an empty list.',
  })
  agents!: AgentActivityDto[];

  @ApiProperty({
    type: [AgentExchangeDto],
    description:
      'Open questions between agents the caller may see. Never the task, ' +
      'the reason or the answer.',
  })
  exchanges!: AgentExchangeDto[];

  @ApiProperty({ description: 'The server clock of this answer, ISO 8601.' })
  at!: string;
}
