import { OmitType, PartialType } from '@nestjs/swagger';
import { CreateTemplateDto } from './createTemplate.dto';

export class UpdateTemplateDto extends PartialType(
  // The audience changes only through PUT /templates/:id/audience, which
  // warns about the Users' agents first (RANCH-61).
  OmitType(CreateTemplateDto, ['audience'] as const),
) {}
