import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn } from 'class-validator';
import {
  ANSWER_RULE_CHOICES,
  ANSWER_RULES,
  type AnswerRuleChoiceTypes,
  type AnswerRuleTypes,
} from '#/agent/agent/domain/answerRule';

export class AgentAnswersAlsoDecidesDto {
  @ApiProperty({ description: 'The agent has an active share link.' })
  shareLink: boolean;

  @ApiProperty({
    description: 'The agent is public, so a site may embed it.',
  })
  embed: boolean;
}

/** Who the agent answers: in the state read, and what a choice answers. */
export class AgentAnswersDto {
  @ApiProperty({
    enum: ANSWER_RULES,
    description:
      'What the agent’s own store says now: everyone (everyone who writes), let_in (only people let in), or other (a rule set from the agent’s chat that is neither). It can be about 30 s behind a running agent.',
  })
  rule: AnswerRuleTypes;

  @ApiPropertyOptional({
    description: 'The rule’s name as the runtime has it, when rule is other.',
  })
  runtimeName?: string;

  @ApiPropertyOptional({
    enum: ANSWER_RULE_CHOICES,
    description:
      'The choice that waits for the agent’s next start. Absent when none does.',
  })
  chosen?: AnswerRuleChoiceTypes;

  @ApiProperty({
    type: AgentAnswersAlsoDecidesDto,
    description:
      'The rule is the agent’s, not the bot’s, so it reaches further where the agent has an embed or a share link. An embed’s visitors are put to the rule. A share link’s visitors are never asked for a code: under everyone they are answered as everyone else is, under any other rule as guests with fewer tools.',
  })
  alsoDecides: AgentAnswersAlsoDecidesDto;
}

/** The body of `PUT /agents/:id/channels/answers`. */
export class SetAgentAnswerRuleDto {
  @ApiProperty({
    enum: ANSWER_RULE_CHOICES,
    description:
      'everyone: the agent answers everyone who writes. let_in: only people let in.',
  })
  @IsIn(ANSWER_RULE_CHOICES)
  rule: AnswerRuleChoiceTypes;
}
