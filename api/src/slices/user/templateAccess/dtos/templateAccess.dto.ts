import { ApiProperty } from '@nestjs/swagger';

export class TemplateAccessRowDto {
  @ApiProperty()
  id: string;

  @ApiProperty()
  name: string;

  @ApiProperty({ enum: ['private', 'admins', 'users'] })
  audience: 'private' | 'admins' | 'users';
}

export class OfferedTemplateRowDto extends TemplateAccessRowDto {
  @ApiProperty({
    enum: ['role', 'added'],
    description: 'Why the user gets it.',
  })
  source: 'role' | 'added';
}

export class TemplateEntryRowDto extends TemplateAccessRowDto {
  @ApiProperty({
    description:
      'False when the exception no longer changes anything and may be cleared.',
  })
  needed: boolean;
}

export class TemplateAccessDto {
  @ApiProperty({ description: 'No exception inside the caller’s view.' })
  followsRole: boolean;

  @ApiProperty({
    type: [OfferedTemplateRowDto],
    description: 'The templates the user gets, inside the caller’s view.',
  })
  templates: OfferedTemplateRowDto[];

  @ApiProperty({ type: [TemplateEntryRowDto] })
  added: TemplateEntryRowDto[];

  @ApiProperty({ type: [TemplateEntryRowDto] })
  removed: TemplateEntryRowDto[];

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'The optimistic version to send back with PUT.',
  })
  version: string | null;
}
