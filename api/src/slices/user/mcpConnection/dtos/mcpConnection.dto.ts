import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsIn,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
} from 'class-validator';
import {
  MCP_CONNECTION_DEFAULT_DAYS,
  MCP_CONNECTION_LABEL_MAX,
  MCP_CONNECTION_TERMS_DAYS,
} from '../domain/mcpConnection.types';

export class McpConnectionDto {
  @ApiProperty({ example: 'mcpconn-0b9f…' })
  id: string;

  @ApiProperty({ description: 'The account the connection acts as.' })
  userId: string;

  @ApiProperty({ example: 'Laptop, coding agent' })
  label: string;

  @ApiProperty({ description: 'Last 4 characters of the key, for display.' })
  prefix: string;

  @ApiPropertyOptional({ nullable: true })
  lastUsedAt: Date | null;

  @ApiProperty({
    description:
      'When the connection ends by itself. Set at creation, never changed.',
  })
  expiresAt: Date;

  @ApiProperty()
  createdAt: Date;

  @ApiProperty({
    enum: ['key', 'browser'],
    description:
      'How the client got its key: `key` made on the connect page, `browser` signed in through the consent page.',
  })
  kind: 'key' | 'browser';

  @ApiPropertyOptional({
    nullable: true,
    description:
      'For `browser`: the host of the address the client described itself at.',
  })
  clientHost: string | null;
}

export class MyMcpConnectionsDto {
  @ApiProperty({
    description: 'The address of this installation’s tool server.',
    example: 'https://api.example.com/mcp/mcp',
  })
  serverUrl: string;

  @ApiProperty({ type: [McpConnectionDto] })
  connections: McpConnectionDto[];
}

export class CreateMcpConnectionDto {
  @ApiProperty({ example: 'Laptop, coding agent' })
  @IsString()
  @MinLength(1)
  @MaxLength(MCP_CONNECTION_LABEL_MAX)
  label: string;

  @ApiPropertyOptional({
    description: 'How long the connection lasts, in days.',
    enum: MCP_CONNECTION_TERMS_DAYS,
    default: MCP_CONNECTION_DEFAULT_DAYS,
  })
  @IsOptional()
  @IsIn([...MCP_CONNECTION_TERMS_DAYS])
  days?: number;
}

export class CreatedMcpConnectionDto {
  @ApiProperty({ type: McpConnectionDto })
  connection: McpConnectionDto;

  @ApiProperty({
    description:
      'The key, in this answer and in no other: only its hash is stored.',
    example: 'rmc_abcDEF…xyz',
  })
  key: string;
}
