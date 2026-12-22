import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsArray, IsIn, IsOptional, IsString } from 'class-validator';

export class SetTemplateAccessDto {
  @ApiProperty({
    type: [String],
    description: 'Templates added for this user, beyond the role’s.',
  })
  @IsArray()
  @IsString({ each: true })
  added: string[];

  @ApiProperty({
    type: [String],
    description: 'Templates the role gives that this user does not get.',
  })
  @IsArray()
  @IsString({ each: true })
  removed: string[];

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description: 'The version read; null when never edited.',
  })
  @IsOptional()
  @IsString()
  version?: string | null;

  @ApiPropertyOptional({
    enum: ['keep', 'deny'],
    description:
      'Required after a 409 TEMPLATE_REMOVAL_HAS_AGENTS: keep the user’s agents built from the templates taken away, or deny them to the user.',
  })
  @IsOptional()
  @IsIn(['keep', 'deny'])
  agents?: 'keep' | 'deny';
}
