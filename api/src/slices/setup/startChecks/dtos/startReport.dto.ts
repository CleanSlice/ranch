import { ApiProperty } from '@nestjs/swagger';

export class StartReportLineDto {
  @ApiProperty({
    description: 'Which rule the line is about, as a stable key.',
    example: 'short_signing_secret',
  })
  kind!: string;

  @ApiProperty({
    description:
      'Which thing the line is about: the name of a setting or of a row. Never a value.',
    example: 'JWT_SECRET',
  })
  name!: string;

  @ApiProperty({ description: 'The sentence of the kind, for a person.' })
  text!: string;
}

export class StartReportDto {
  @ApiProperty({ description: 'When the running API started, ISO 8601.' })
  startedAt!: string;

  @ApiProperty({ type: [StartReportLineDto] })
  lines!: StartReportLineDto[];
}
