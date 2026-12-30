import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsNotEmpty, IsString, MaxLength } from 'class-validator';
import { TemplateCardDto } from '#/agent/template/dtos/templateCard.dto';
import {
  AGENT_NAME_MAX,
  type AgentOfferReasonTypes,
} from '../domain/userAgent.types';

export class AgentOfferQuotaDto {
  @ApiProperty({ description: 'How many agents the account may own' })
  quota: number;

  @ApiProperty({ description: 'How many it owns now' })
  owned: number;
}

/** Whether the signed-in person can create an agent, and from what (RANCH-64). */
export class AgentOfferDto {
  @ApiProperty()
  canCreate: boolean;

  @ApiProperty({
    type: String,
    nullable: true,
    enum: ['quota_zero', 'quota_reached', 'no_templates'],
    description: 'Why the form is closed; null when it is open.',
  })
  reason: AgentOfferReasonTypes | null;

  @ApiProperty({
    type: AgentOfferQuotaDto,
    nullable: true,
    description: 'Null for an Owner or Admin: their agents are not counted.',
  })
  quota: AgentOfferQuotaDto | null;

  @ApiProperty({
    description:
      'False when the cluster has no free slot for one more agent now: a create would answer NO_ROOM. True when the capacity is unknown, as the create does not refuse then. Does not change canCreate.',
  })
  hasRoom: boolean;

  @ApiProperty({ type: TemplateCardDto, isArray: true })
  templates: TemplateCardDto[];
}

/** A person's own agent: a template and a name, nothing else (FR-002). */
export class CreateMyAgentDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  templateId: string;

  @ApiProperty({ minLength: 1, maxLength: AGENT_NAME_MAX })
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @IsNotEmpty({ message: 'name must not be empty' })
  @MaxLength(AGENT_NAME_MAX)
  name: string;
}
