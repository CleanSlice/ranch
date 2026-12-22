import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsString,
  IsOptional,
  IsObject,
  IsBoolean,
  IsArray,
  MaxLength,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import { SetAgentLimitsDto } from '#/agent/limit/dtos';
import { IsAgentResources } from './agentResources.validator';

class AgentResourcesDto {
  @ApiProperty({ example: '500m' })
  @IsString()
  cpu: string;

  @ApiProperty({ example: '512Mi' })
  @IsString()
  memory: string;
}

export class CreateAgentDto {
  @ApiProperty()
  @IsString()
  name: string;

  @ApiProperty()
  @IsString()
  templateId: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  llmCredentialId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsObject()
  config?: Record<string, unknown>;

  @ApiPropertyOptional({
    description:
      'The pod’s CPU and memory limits, as Kubernetes quantities. At least 100m and 512Mi: every agent pod requests that much, and a limit below it is refused (RANCH-67). An agent that uses the browser needs about 2Gi.',
  })
  @IsOptional()
  @ValidateNested()
  @Type(() => AgentResourcesDto)
  @IsAgentResources()
  resources?: AgentResourcesDto;

  @ApiPropertyOptional({
    description:
      'When true, the agent is visible on the public landing page to unauthenticated visitors.',
  })
  @IsOptional()
  @IsBoolean()
  isPublic?: boolean;

  @ApiPropertyOptional({
    type: [String],
    description:
      'Origins (scheme + host + port) authorized to open browser WebSockets to this bot without a JWT. Only consulted when isPublic=true.',
    example: ['https://bridle.cleanslice.org', 'http://localhost:5173'],
  })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  allowedOrigins?: string[];

  @ApiPropertyOptional({
    type: SetAgentLimitsDto,
    nullable: true,
    description:
      'Request limits, saved together with the rest (CLEAN-224). A public ' +
      'agent needs at least one: making an agent public without limits, or ' +
      'removing the last limit from a public one, is refused with ' +
      'PUBLIC_AGENT_NEEDS_LIMITS. Null switches limits off; absent leaves ' +
      'them as they are.',
  })
  @IsOptional()
  @ValidateNested()
  @Type(() => SetAgentLimitsDto)
  limits?: SetAgentLimitsDto | null;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  knowledgeIds?: string[];

  @ApiPropertyOptional({
    description:
      'When true, the agent is created as the Ranch assistant: any existing one becomes an ordinary agent and is restarted, and this agent starts as the assistant. Owner only, and only with `builtFromFingerprint`: without it the answer is a 409 that carries what the agent would be built from.',
  })
  @IsOptional()
  @IsBoolean()
  isAdmin?: boolean;

  @ApiPropertyOptional({
    description:
      'With `isAdmin`: the fingerprint of what this agent would be built from, as the 409 of the same request without it listed it (RANCH-79).',
  })
  @IsOptional()
  @IsString()
  @MaxLength(128)
  builtFromFingerprint?: string;
}
