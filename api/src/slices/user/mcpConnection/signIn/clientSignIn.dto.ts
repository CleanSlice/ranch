import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsBoolean,
  IsIn,
  IsOptional,
  IsString,
  MaxLength,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import { MCP_CONNECTION_TERMS_DAYS } from '../domain/mcpConnection.types';

/** What the client put in the address of the consent page, passed on as it came. */
export class SignInRequestDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  clientId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  redirectUri?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(200)
  codeChallenge?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(20)
  codeChallengeMethod?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  state?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  resource?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(20)
  responseType?: string;
}

export class SignInClientDto {
  @ApiProperty({
    description: 'The name the client gave itself; never checked.',
  })
  name: string;

  @ApiProperty({
    description: 'Host of the address that describes the client.',
  })
  host: string;

  @ApiProperty()
  redirectUri: string;

  @ApiProperty({
    description: 'The person is sent back to the client’s own site over https.',
  })
  verified: boolean;

  @ApiProperty({
    description: 'The person is sent back to a program on this computer.',
  })
  local: boolean;
}

export class SignInInspectionDto {
  @ApiProperty({ enum: ['ok', 'off', 'expired', 'bad_redirect', 'bad_client'] })
  status: 'ok' | 'off' | 'expired' | 'bad_redirect' | 'bad_client';

  @ApiPropertyOptional({ type: SignInClientDto, nullable: true })
  client: SignInClientDto | null;

  @ApiPropertyOptional({
    description: 'bad_redirect: what the client asked for.',
  })
  requested?: string;

  @ApiPropertyOptional({
    description: 'bad_redirect: what the client describes.',
  })
  described?: string;

  @ApiProperty({ type: [Number] })
  terms: number[];

  @ApiProperty()
  defaultDays: number;

  @ApiProperty({ description: 'Connections one account may hold.' })
  limit: number;
}

export class SignInDecisionDto {
  @ApiProperty({ type: SignInRequestDto })
  @ValidateNested()
  @Type(() => SignInRequestDto)
  request: SignInRequestDto;

  @ApiProperty()
  @IsBoolean()
  allow: boolean;

  @ApiPropertyOptional({ enum: MCP_CONNECTION_TERMS_DAYS })
  @IsOptional()
  @IsIn([...MCP_CONNECTION_TERMS_DAYS])
  days?: number;
}

export class SignInOutcomeDto {
  @ApiProperty({ enum: ['redirect', 'limit', 'refused'] })
  status: 'redirect' | 'limit' | 'refused';

  @ApiPropertyOptional({
    description: 'redirect: where to send the person, back to the client.',
  })
  redirectTo?: string;

  @ApiPropertyOptional({
    nullable: true,
    description: 'redirect, when allowed: when the connection will end.',
  })
  until?: Date | null;

  @ApiPropertyOptional({ type: SignInInspectionDto })
  inspection?: SignInInspectionDto;
}
