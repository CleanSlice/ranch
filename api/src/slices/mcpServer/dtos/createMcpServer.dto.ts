import { ApiProperty } from '@nestjs/swagger';
import {
  IsBoolean,
  IsIn,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';

export class CreateMcpServerDto {
  @ApiProperty()
  @IsString()
  @MaxLength(80)
  name: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  description?: string | null;

  // Held to the outside-address rule by McpServerService (RANCH-79), which
  // knows the Owner's internal host list and the run mode; the validator
  // here only says "a string".
  @ApiProperty({
    example: 'https://tools.example.com/mcp',
    description:
      'Address of the MCP endpoint: https, without a user name or a ' +
      'password, on a public host or on one the Owner listed under ' +
      'Settings → Internal hosts. A refused address is a 400 with code ' +
      'OUTSIDE_ADDRESS_REFUSED, a reason and a sentence saying why.',
  })
  @IsString()
  url: string;

  @ApiProperty({ required: false, enum: ['streamableHttp', 'sse'] })
  @IsOptional()
  @IsIn(['streamableHttp', 'sse'])
  transport?: 'streamableHttp' | 'sse';

  @ApiProperty({ required: false, enum: ['none', 'bearer', 'header', 'oauth'] })
  @IsOptional()
  @IsIn(['none', 'bearer', 'header', 'oauth'])
  authType?: 'none' | 'bearer' | 'header' | 'oauth';

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  authValue?: string | null;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsBoolean()
  enabled?: boolean;
}
