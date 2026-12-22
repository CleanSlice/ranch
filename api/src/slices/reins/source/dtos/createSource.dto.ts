import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsString, IsOptional, IsEnum } from 'class-validator';
import { SourceTypes } from '../domain/source.types';

const SOURCE_TYPES: SourceTypes[] = ['file', 'url', 'text'];

export class CreateSourceDto {
  @ApiProperty({ enum: SOURCE_TYPES })
  @IsEnum(SOURCE_TYPES)
  type: SourceTypes;

  @ApiProperty()
  @IsString()
  name: string;

  // Held to the outside-address rule by the service (RANCH-79), which
  // knows the Owner's internal host list and the run mode.
  @ApiPropertyOptional({
    example: 'https://docs.example.com/returns',
    description:
      'For type=url: the page address. https and public; a host inside ' +
      'this installation is accepted only when the Owner listed it under ' +
      'Settings → Internal hosts. A refused address is a 400 with code ' +
      'OUTSIDE_ADDRESS_REFUSED and a sentence saying why.',
  })
  @IsOptional()
  @IsString()
  url?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  content?: string;
}
