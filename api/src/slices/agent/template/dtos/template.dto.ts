import { ApiProperty } from '@nestjs/swagger';

export class TemplateCreatorDto {
  @ApiProperty()
  id: string;

  @ApiProperty({ type: String, nullable: true })
  name: string | null;

  @ApiProperty({ type: String, nullable: true })
  email: string | null;
}

export class TemplateDto {
  @ApiProperty()
  id: string;

  @ApiProperty()
  name: string;

  @ApiProperty()
  description: string;

  @ApiProperty()
  image: string;

  @ApiProperty()
  defaultConfig: Record<string, unknown>;

  @ApiProperty()
  defaultResources: { cpu: string; memory: string };

  @ApiProperty({ type: [String] })
  defaultKnowledgeIds: string[];

  @ApiProperty({
    type: [String],
    description:
      'Questions an empty chat with one of its agents offers as buttons (RANCH-108).',
  })
  exampleQuestions: string[];

  @ApiProperty({
    type: [String],
    description: 'IDs of skills attached to this template.',
  })
  skillIds: string[];

  @ApiProperty({
    type: [String],
    nullable: true,
    description:
      'Documents MCP tool names agents of this template may list and call; null means every tool (CLEAN-209).',
  })
  toolAllowlist: string[] | null;

  @ApiProperty({
    type: [String],
    description: 'IDs of MCP servers attached to this template.',
  })
  mcpServerIds: string[];

  @ApiProperty({
    description:
      'True when the Ranch assistant is built from this resource (CLEAN-271): only the Owner can change it, and a console shows it read-only to anybody else.',
  })
  assistantDependency: boolean;

  @ApiProperty({
    enum: ['private', 'admins', 'users'],
    description: 'Who sees the template (RANCH-61).',
  })
  audience: 'private' | 'admins' | 'users';

  @ApiProperty({
    type: String,
    nullable: true,
    description:
      'The LLM credential agents created from it run on (RANCH-64); null when the creation picks one.',
  })
  llmCredentialId: string | null;

  @ApiProperty({
    type: TemplateCreatorDto,
    nullable: true,
    description:
      'Who created or installed it; null when not recorded. name and email are null for a removed account, and for a reader who is not an operator.',
  })
  createdBy: TemplateCreatorDto | null;

  @ApiProperty({ description: 'True when the reader created it.' })
  createdByMe: boolean;

  @ApiProperty({
    description:
      "True when the creator holds the Owner role: the installation's own template, shown with no creator mark (RANCH-61).",
  })
  createdByOwner: boolean;

  @ApiProperty({
    description:
      'True when the reader may change it: its creator or the Owner (RANCH-61).',
  })
  canManage: boolean;

  @ApiProperty()
  createdAt: Date;

  @ApiProperty()
  updatedAt: Date;
}
