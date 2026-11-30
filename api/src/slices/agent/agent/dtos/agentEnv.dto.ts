import { ApiProperty } from '@nestjs/swagger';

/**
 * One env var as the agent pod receives it, as a person may read it: a
 * stored secret is write-only (CLEAN-275), so its value is withheld, and so
 * is the value of any name not filed as shown (`AGENT_ENV_SHOWN`).
 * `MCP_SERVERS_B64` is shown without the servers' credentials.
 */
export class AgentEnvVarDto {
  @ApiProperty({ example: 'LOG_LEVEL' })
  name: string;

  @ApiProperty({
    type: String,
    nullable: true,
    example: 'debug',
    description: 'The value; null when it is withheld.',
  })
  value: string | null;

  @ApiProperty({
    description:
      'True when the value is a secret (or a name not filed as shown) and is not returned. The pod still receives it.',
  })
  withheld: boolean;
}
