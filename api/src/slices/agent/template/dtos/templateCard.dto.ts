import { ApiProperty } from '@nestjs/swagger';
import {
  TEMPLATE_USE_CASES,
  type TemplateUseCaseTypes,
} from '../domain/template.types';
import type { ITemplateCard } from '../domain/templateCard';

/** A template as a person choosing one sees it, a guest included (RANCH-117). */
export class TemplateCardDto implements ITemplateCard {
  @ApiProperty()
  id: string;

  @ApiProperty()
  name: string;

  @ApiProperty()
  description: string;

  @ApiProperty({
    enum: TEMPLATE_USE_CASES,
    enumName: 'TemplateUseCase',
    nullable: true,
    description: 'What the template is for; null when not set.',
  })
  useCase: TemplateUseCaseTypes | null;

  @ApiProperty({
    description: 'Plain text with its line breaks, empty when not set.',
  })
  longDescription: string;

  @ApiProperty({
    type: [String],
    description:
      'What must be prepared before an agent made from it is useful, one sentence each.',
  })
  needs: string[];

  @ApiProperty({
    type: [String],
    description: 'Questions an empty chat with an agent made from it offers.',
  })
  exampleQuestions: string[];

  @ApiProperty({ description: 'How many skills the template brings' })
  skills: number;

  @ApiProperty({ description: 'How many tool servers the template brings' })
  mcpServers: number;

  @ApiProperty({ description: 'How many knowledge bases the template binds' })
  knowledgeBases: number;

  @ApiProperty({ example: '1000m' })
  cpu: string;

  @ApiProperty({ example: '2Gi' })
  memory: string;

  @ApiProperty({
    type: String,
    nullable: true,
    description:
      'Path of the uploaded picture on this API; null means the drawn one.',
  })
  pictureUrl: string | null;

  @ApiProperty({
    description:
      'True when the template is offered to Users and is not the Ranch assistant’s own.',
  })
  official: boolean;
}
