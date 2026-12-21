import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString, MaxLength } from 'class-validator';

/**
 * What an agent is built from, as the Owner reads it before the agent
 * becomes the Ranch assistant (RANCH-79). Names and addresses: a stored
 * credential is a yes or a no, a secret is its name.
 */
export class BuiltFromTemplateDto {
  @ApiProperty()
  id: string;

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Null when the template is gone.',
  })
  name: string | null;

  @ApiProperty({ type: String, nullable: true })
  image: string | null;

  @ApiProperty({ type: String, nullable: true })
  version: string | null;

  @ApiProperty({
    description: 'Files the template copies into the agent at each restart.',
  })
  files: number;
}

export class BuiltFromSkillDto {
  @ApiProperty()
  id: string;

  @ApiProperty()
  name: string;

  @ApiProperty()
  title: string;
}

export class BuiltFromToolServerDto {
  @ApiProperty()
  id: string;

  @ApiProperty()
  name: string;

  @ApiProperty()
  url: string;

  @ApiProperty()
  transport: string;

  @ApiProperty()
  authType: string;

  @ApiProperty({
    description: 'Whether a credential is stored for it. Never the credential.',
  })
  hasCredential: boolean;

  @ApiProperty()
  enabled: boolean;

  @ApiProperty()
  builtIn: boolean;
}

export class BuiltFromModelDto {
  @ApiProperty()
  id: string;

  @ApiProperty({ type: String, nullable: true })
  label: string | null;

  @ApiProperty({ type: String, nullable: true })
  provider: string | null;

  @ApiProperty({ type: String, nullable: true })
  model: string | null;
}

export class BuiltFromKnowledgeDto {
  @ApiProperty()
  id: string;

  @ApiProperty()
  name: string;
}

export class BuiltFromChannelDto {
  @ApiProperty()
  type: string;

  @ApiProperty({ type: String, nullable: true })
  name: string | null;
}

export class BuiltFromFileDto {
  @ApiProperty()
  path: string;

  @ApiProperty()
  size: number;
}

export class BuiltFromStateDto {
  @ApiProperty()
  folder: string;

  @ApiProperty()
  files: number;
}

export class BuiltFromWorkspaceDto {
  @ApiProperty({
    type: [BuiltFromFileDto],
    description:
      'Files a restart keeps as they are: identity files of its own, skills that are not its template’s, and what its template does not bring. The first hundred by path.',
  })
  kept: BuiltFromFileDto[];

  @ApiProperty({ description: 'How many such files there are in all.' })
  keptTotal: number;

  @ApiProperty({
    type: [BuiltFromFileDto],
    description:
      'Files in the folders the runtime writes to (data, memory, sessions, workspace) that somebody wrote through Ranch instead: the console, a tool or an import. Part of the fingerprint. The first hundred by path.',
  })
  written: BuiltFromFileDto[];

  @ApiProperty({ description: 'How many such files there are in all.' })
  writtenTotal: number;

  @ApiProperty({
    type: [BuiltFromStateDto],
    description:
      'What those folders hold, counted by folder. What the pod itself wrote there is not part of the fingerprint.',
  })
  state: BuiltFromStateDto[];
}

export class AgentBuiltFromDto {
  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Null for an agent that is not created yet.',
  })
  agentId: string | null;

  @ApiProperty()
  name: string;

  @ApiProperty()
  isAssistant: boolean;

  @ApiProperty({
    description:
      'One string for the whole build, more than is listed here included: the contents of the skills, every file of the template, every kept file, and row fields that are not lines of the list (the template’s manifest, its own model credential and default resources, the agent’s resources, its channel files with the groups a bot answers in, and the agents it is connected to). Not included: the contents of its knowledge bases, the files the pod itself wrote, and who has been given access to the agent. Sent back with the promotion.',
  })
  fingerprint: string;

  @ApiProperty({ type: BuiltFromTemplateDto })
  template: BuiltFromTemplateDto;

  @ApiProperty({ type: [BuiltFromSkillDto] })
  skills: BuiltFromSkillDto[];

  @ApiProperty({ type: [BuiltFromToolServerDto] })
  toolServers: BuiltFromToolServerDto[];

  @ApiProperty({ type: BuiltFromModelDto, nullable: true })
  model: BuiltFromModelDto | null;

  @ApiProperty({ type: [BuiltFromKnowledgeDto] })
  knowledge: BuiltFromKnowledgeDto[];

  @ApiProperty({ type: [String], description: 'Names of its secrets.' })
  secrets: string[];

  @ApiProperty({ type: [BuiltFromChannelDto] })
  channels: BuiltFromChannelDto[];

  @ApiProperty({ type: BuiltFromWorkspaceDto })
  workspace: BuiltFromWorkspaceDto;
}

export class PromoteAdminDto {
  @ApiPropertyOptional({
    description:
      'The fingerprint of GET /agents/:id/built-from as the Owner read it. Without it, or with one that is not the build as it is now, the answer is a 409 that carries the list again.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(128)
  fingerprint?: string;
}

/** The 409 of a promotion that did not carry the fingerprint of today. */
export class AssistantBuildRefusalDto {
  @ApiProperty({ example: 409 })
  statusCode: number;

  @ApiProperty({ example: 'Conflict' })
  error: string;

  @ApiProperty({ enum: ['ASSISTANT_BUILD_UNSEEN', 'ASSISTANT_BUILD_CHANGED'] })
  code: string;

  @ApiProperty()
  message: string;

  @ApiProperty({ type: AgentBuiltFromDto })
  builtFrom: AgentBuiltFromDto;
}
