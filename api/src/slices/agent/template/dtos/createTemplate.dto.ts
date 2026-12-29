import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsString, IsOptional, IsObject, IsArray, IsIn } from 'class-validator';
import {
  EXAMPLE_QUESTIONS_MAX,
  LONG_DESCRIPTION_MAX,
  NEEDS_MAX,
  TEMPLATE_AUDIENCES,
  TEMPLATE_USE_CASES,
  type TemplateAudienceTypes,
  type TemplateUseCaseTypes,
} from '../domain/template.types';
import { IsAgentResources } from '#/agent/agent/dtos/agentResources.validator';
import { IsTemplateText } from './templateText.validator';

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
    type: [String],
    maxItems: EXAMPLE_QUESTIONS_MAX,
    description:
      'Questions an empty chat with an agent made from it offers as buttons (RANCH-108). Share visitors see them too. At most 4, each up to 200 characters.',
  })
  @IsOptional()
  @IsTemplateText()
  exampleQuestions?: string[];

  @ApiPropertyOptional({
    enum: TEMPLATE_USE_CASES,
    enumName: 'TemplateUseCase',
    nullable: true,
    description:
      'What the template is for, shown on its card (RANCH-117); null clears it.',
  })
  @IsOptional()
  @IsIn(TEMPLATE_USE_CASES)
  useCase?: TemplateUseCaseTypes | null;

  @ApiPropertyOptional({
    maxLength: LONG_DESCRIPTION_MAX,
    description:
      'What people choosing a template read about it (RANCH-117): plain text with its line breaks, up to 2000 characters. An empty string clears it.',
  })
  @IsOptional()
  @IsTemplateText()
  longDescription?: string;

  @ApiPropertyOptional({
    type: [String],
    maxItems: NEEDS_MAX,
    description:
      'What must be prepared before an agent made from it is useful, one sentence each (RANCH-117). At most 6, each up to 200 characters. An empty list clears them.',
  })
  @IsOptional()
  @IsTemplateText()
  needs?: string[];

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
