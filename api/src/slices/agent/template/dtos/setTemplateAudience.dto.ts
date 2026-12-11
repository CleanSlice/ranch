import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional, IsString } from 'class-validator';
import {
  TEMPLATE_AUDIENCES,
  type TemplateAudienceTypes,
} from '../domain/template.types';

export class SetTemplateAudienceDto {
  @ApiProperty({ enum: TEMPLATE_AUDIENCES })
  @IsIn(TEMPLATE_AUDIENCES as unknown as string[])
  audience: TemplateAudienceTypes;

  @ApiPropertyOptional({
    enum: ['keep', 'deny'],
    description:
      'Required after a 409 TEMPLATE_AUDIENCE_HAS_USER_AGENTS: keep the Users’ agents built from it, or deny each to its owner.',
  })
  @IsOptional()
  @IsIn(['keep', 'deny'])
  agents?: 'keep' | 'deny';

  @ApiPropertyOptional({
    description:
      'The template’s updatedAt as read; a newer one answers 409 TEMPLATE_CHANGED.',
  })
  @IsOptional()
  @IsString()
  version?: string;
}
