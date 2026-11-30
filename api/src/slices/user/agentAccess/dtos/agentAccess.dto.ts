import { ApiProperty } from '@nestjs/swagger';
import {
  AgentAccessOutcomeKinds,
  IAgentAccessOutcome,
  IAgentAccessSummary,
  IAgentAccessView,
} from '../domain/agentAccess.types';

const OUTCOME_KINDS: AgentAccessOutcomeKinds[] = [
  'all',
  'all_except',
  'only',
  'none',
];

export class AgentAccessOutcomeDto implements IAgentAccessOutcome {
  @ApiProperty({
    enum: OUTCOME_KINDS,
    enumName: 'AgentAccessOutcomeKinds',
    description:
      'Among the agents the caller can see (every agent, for the Owner). ' +
      '`all`: reaches every one of them. `all_except`: every one except ' +
      '`count` denied. `only`: only the `count` allowed; 0 when every ' +
      'allowed agent is outside the view. `none`: limited with no allowed ' +
      'agent left anywhere, needs review. Not a statement about the whole ' +
      'account when `hasEntriesOutsideView` is true.',
  })
  kind: AgentAccessOutcomeKinds;

  @ApiProperty({
    description:
      'The entries behind `kind` that the caller can see: denied for ' +
      '`all_except`, allowed for `only`, 0 otherwise. Never a count of ' +
      'anything outside the view.',
  })
  count: number;
}

/** The mark of one account on the user list. */
export class AgentAccessSummaryDto implements IAgentAccessSummary {
  @ApiProperty({ enum: OUTCOME_KINDS, enumName: 'AgentAccessOutcomeKinds' })
  kind: AgentAccessOutcomeKinds;

  @ApiProperty({
    description:
      'True when the account is limited and its last allowed agent is gone: ' +
      'it reaches no agents until somebody edits its access.',
  })
  needsReview: boolean;
}

export class AgentAccessDto implements IAgentAccessView {
  @ApiProperty()
  userId: string;

  @ApiProperty({
    type: [String],
    description: 'Allowed agents, among the ones the caller reaches.',
  })
  allowed: string[];

  @ApiProperty({
    type: [String],
    description: 'Denied agents, among the ones the caller reaches.',
  })
  denied: string[];

  @ApiProperty({
    type: AgentAccessOutcomeDto,
    description: 'What the lists come to among the agents the caller can see.',
  })
  visibleOutcome: AgentAccessOutcomeDto;

  @ApiProperty({
    description:
      'Of the whole account: limited with no allowed agent left, so it ' +
      'reaches no agents until somebody edits its access.',
  })
  needsReview: boolean;

  @ApiProperty({
    description:
      'True when the account has entries, or reaches agents, that the ' +
      'caller cannot see. No id, name or number of those is returned.',
  })
  hasEntriesOutsideView: boolean;

  @ApiProperty({
    type: String,
    nullable: true,
    description:
      'Send it back with PUT. Null for an account whose access was never ' +
      'edited.',
  })
  version: string | null;
}
