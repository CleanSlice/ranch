import { ApiProperty } from '@nestjs/swagger';

/**
 * A setting as every route answers it (CLEAN-275). A stored secret is
 * write-only, for everybody: the value of a key the catalogue does not file
 * as `secret: false` is withheld (`value: null`, `secret: true`), and `set`
 * says whether one is stored.
 */
export class SettingDto {
  @ApiProperty()
  id: string;

  @ApiProperty()
  group: string;

  @ApiProperty()
  name: string;

  @ApiProperty({ enum: ['string', 'json'] })
  valueType: string;

  @ApiProperty({
    nullable: true,
    description:
      'The value; null when it is withheld (secret is true). A string for valueType=string, any JSON otherwise.',
  })
  value: unknown;

  @ApiProperty({
    description:
      'True when the value is withheld: a secret, or a key the settings catalogue does not know. It is written, never read back.',
  })
  secret: boolean;

  @ApiProperty({ description: 'Whether a value is stored.' })
  set: boolean;

  @ApiProperty()
  updatedAt: Date;
}
