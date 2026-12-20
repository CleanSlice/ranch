import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString, IsUrl } from 'class-validator';

export class AddFromSitemapDto {
  // The address is held to the outside-address rule by the service
  // (RANCH-79), which knows the Owner's internal host list and the run mode;
  // the validator here only says "an address".
  @ApiProperty({
    example: 'https://docs.example.com/sitemap.xml',
    description:
      'Address of the sitemap. https and public; a host inside this ' +
      'installation is accepted only when the Owner listed it under ' +
      'Settings → Internal hosts. A refused address is a 400 with code ' +
      'OUTSIDE_ADDRESS_REFUSED and a sentence saying why.',
  })
  @IsUrl({ require_protocol: true })
  sitemapUrl: string;

  // Optional full-URL prefix used to filter which sitemap entries become
  // sources. Without it every page in the sitemap is queued, which for a
  // large docs site is rarely what the user wants.
  @ApiPropertyOptional({
    example: 'https://docs.example.com/guide/',
  })
  @IsOptional()
  @IsString()
  urlPrefix?: string;
}

export class AddFromSitemapResultDto {
  @ApiProperty({ example: 47 })
  added: number;

  @ApiProperty({ example: 51 })
  discovered: number;

  @ApiProperty({
    example: 2,
    description:
      'Pages the sitemap lists that are not accepted as a source (not ' +
      'https, credentials in the address, a host inside this installation). ' +
      'They are not stored and not counted in discovered.',
  })
  skipped: number;
}
