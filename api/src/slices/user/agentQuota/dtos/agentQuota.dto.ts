import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsInt, IsOptional, IsString, Max, Min } from 'class-validator';
import { MAX_AGENT_QUOTA } from '../domain/quotaRule';

export class AgentQuotaDto {
  @ApiProperty({ description: 'How many agents the user may own.' })
  quota: number;

  @ApiProperty({
    enum: ['role', 'user'],
    description: 'From the User role, or set for this user.',
  })
  source: 'role' | 'user';

  @ApiProperty({ description: 'The User role’s number.' })
  roleQuota: number;

  @ApiProperty({ description: 'How many agents the user created.' })
  owned: number;

  @ApiProperty({
    description: 'How many more than the quota the user owns; 0 within it.',
  })
  over: number;

  @ApiProperty({ type: String, nullable: true })
  version: string | null;
}

export class SetAgentQuotaDto {
  @ApiProperty({ minimum: 0, maximum: MAX_AGENT_QUOTA })
  @IsInt()
  @Min(0)
  @Max(MAX_AGENT_QUOTA)
  quota: number;

  @ApiPropertyOptional({ type: String, nullable: true })
  @IsOptional()
  @IsString()
  version?: string | null;
}

export class RoleOfferUserDto {
  @ApiProperty()
  id: string;

  @ApiProperty()
  name: string;

  @ApiProperty()
  email: string;

  @ApiProperty({
    type: Number,
    nullable: true,
    description: 'The user’s own number; null when they follow the role’s.',
  })
  quota: number | null;

  @ApiProperty({ description: 'Templates added for the user.' })
  added: number;

  @ApiProperty({ description: 'Templates taken away from the user.' })
  removed: number;
}

export class RoleOfferDto {
  @ApiProperty({
    description: 'How many agents every user without their own number may own.',
  })
  quota: number;

  @ApiProperty({ type: String, nullable: true })
  version: string | null;

  @ApiProperty({ description: 'How many templates have the Users audience.' })
  templatesForUsers: number;

  @ApiProperty({
    type: [RoleOfferUserDto],
    description: 'Every user whose quota or templates differ from the role.',
  })
  differing: RoleOfferUserDto[];
}
