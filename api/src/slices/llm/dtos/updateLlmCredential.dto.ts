import { ApiPropertyOptional, OmitType, PartialType } from '@nestjs/swagger';
import { IsOptional, IsString } from 'class-validator';
import { Transform } from 'class-transformer';
import { normalizeCredential } from '../domain/llm.utils';
import { CreateLlmCredentialDto } from './createLlmCredential.dto';

export class UpdateLlmCredentialDto extends PartialType(
  OmitType(CreateLlmCredentialDto, ['apiKey'] as const),
) {
  @ApiPropertyOptional({
    description:
      'A new key replaces the stored one. Omitted or empty keeps it: the edit form is never filled with the stored key (CLEAN-275). A credential cannot be left without a key; delete it instead.',
  })
  @IsOptional()
  @IsString()
  @Transform(({ value }) =>
    typeof value === 'string' ? normalizeCredential(value) : value,
  )
  apiKey?: string;
}
