import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import type {
  IBridleHealthData,
  IBridleAgentHealthView,
  IBridleConnectedAgentView,
} from '../domain';

// The status routes are public. A count of connected browsers is on them
// only for a console session of a person who manages the agent, so it is
// optional wherever it appears, and the installation-wide answer has none
// (RANCH-79).

export class BridleHealthDto implements IBridleHealthData {
  @ApiProperty({ example: true })
  ok: boolean;

  @ApiProperty({
    description: 'Whether any agent runtime is connected via WebSocket',
  })
  agentConnected: boolean;
}

export class BridleAgentHealthDto implements IBridleAgentHealthView {
  @ApiProperty({ example: true })
  ok: boolean;

  @ApiProperty({
    description: 'Whether this agent is connected via WebSocket',
  })
  agentConnected: boolean;

  @ApiPropertyOptional({
    description:
      'Number of browser clients connected to this agent. Present only for a console session of a person who manages the agent.',
  })
  browserClients?: number;

  @ApiProperty({ description: 'Bot identifier' })
  agentId: string;
}

export class BridleConnectedAgentDto implements IBridleConnectedAgentView {
  @ApiProperty({ description: 'Agent identifier' })
  agentId: string;

  @ApiPropertyOptional({
    description:
      'Number of browser clients connected to this agent. Present only on agents the caller manages, as a console session.',
  })
  clients?: number;
}
