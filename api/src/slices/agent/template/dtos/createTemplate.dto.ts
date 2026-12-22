import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsString, IsOptional, IsObject, IsArray, IsIn } from 'class-validator';
import {
  TEMPLATE_AUDIENCES,
  type TemplateAudienceTypes,
} from '../domain/template.types';
import { IsAgentResources } from '#/agent/agent/dtos/agentResources.validator';

export class CreateTemplateDto {
  @ApiProperty()
  @IsString()
  name: string;

  @ApiProperty()
  @IsString()
  description: string;

  @ApiProperty({ example: 'ghcr.io/org/agent:latest' })
  @IsString()
  image: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsObject()
  defaultConfig?: Record<string, unknown>;

  @ApiPropertyOptional({
    description:
      'CPU and memory every agent made from it starts with, as Kubernetes quantities. At least 100m and 512Mi (RANCH-67); an agent that uses the browser needs about 2Gi.',
  })
  @IsOptional()
  @IsObject()
  @IsAgentResources()
  defaultResources?: { cpu: string; memory: string };

  @ApiPropertyOptional()
  @IsOptional()
  @IsObject()
  paddockConfig?: Record<string, unknown>;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  defaultKnowledgeIds?: string[];

  @ApiPropertyOptional({
    enum: TEMPLATE_AUDIENCES,
    description:
      'Who sees the template (RANCH-61): private (its creator and the Owner, the default), admins (every Administrator), users (also what the User role gets).',
  })
  @IsOptional()
  @IsIn(TEMPLATE_AUDIENCES as unknown as string[])
  audience?: TemplateAudienceTypes;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description:
      'The LLM credential agents created from it run on (RANCH-64). It must name an existing credential that can chat (400 otherwise); null or omitted leaves the choice to the creation: the Rancher’s model, else the earliest active one.',
  })
  @IsOptional()
  @IsString()
  llmCredentialId?: string | null;
}
