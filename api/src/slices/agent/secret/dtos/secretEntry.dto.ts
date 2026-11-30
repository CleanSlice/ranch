import { ApiProperty } from '@nestjs/swagger';

export class SecretEntryDto {
  @ApiProperty({ example: 'user-abc/openai_api_key' })
  name!: string;

  @ApiProperty({
    description:
      'Whether the secret holds a value. The value is write-only: no answer returns it or any part of it, to anybody (CLEAN-275).',
  })
  set!: boolean;

  @ApiProperty({ format: 'date-time', nullable: true, type: String })
  updatedAt!: string | null;
}
