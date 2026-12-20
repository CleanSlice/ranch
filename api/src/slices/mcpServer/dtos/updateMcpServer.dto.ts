import { ApiProperty } from '@nestjs/swagger';
import { IsBoolean, IsIn, IsOptional, IsString } from 'class-validator';

export class UpdateMcpServerDto {
  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  name?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  description?: string | null;

  @ApiProperty({
    required: false,
    description:
      'A new address is held to the same rule as at registration (https, ' +
      'no credentials, public or an internal host the Owner listed): 400 ' +
      'OUTSIDE_ADDRESS_REFUSED otherwise. An address that stays as it is ' +
      'is not judged again.',
  })
  @IsOptional()
  @IsString()
  url?: string;

  @ApiProperty({ required: false, enum: ['streamableHttp', 'sse'] })
  @IsOptional()
  @IsIn(['streamableHttp', 'sse'])
  transport?: 'streamableHttp' | 'sse';

  @ApiProperty({ required: false, enum: ['none', 'bearer', 'header', 'oauth'] })
  @IsOptional()
  @IsIn(['none', 'bearer', 'header', 'oauth'])
  authType?: 'none' | 'bearer' | 'header' | 'oauth';

  @ApiProperty({
    required: false,
    nullable: true,
    type: String,
    description:
      'A new credential replaces the stored one; omitted or empty keeps it (the form is never filled with it); null clears it. Never returned (CLEAN-275).',
  })
  @IsOptional()
  @IsString()
  authValue?: string | null;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsBoolean()
  enabled?: boolean;
}
