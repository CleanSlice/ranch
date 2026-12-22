import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsString,
  IsOptional,
  Matches,
  IsUrl,
  IsBoolean,
} from 'class-validator';
import { GITHUB_REPO_PATTERN } from '../data/github.search';

export class ImportSkillDto {
  @ApiProperty({
    example: 'anthropics/skills',
    description:
      'GitHub owner/name as returned by /skills/search: two parts, letters, ' +
      'digits, dots, hyphens and underscores.',
  })
  @IsString()
  @Matches(GITHUB_REPO_PATTERN, {
    message: 'repo must be given as owner/name',
  })
  repo: string;

  @ApiProperty({
    example: 'pdf-skill/SKILL.md',
    description: 'Path to the SKILL.md file inside the repo',
  })
  @IsString()
  path: string;

  @ApiPropertyOptional({
    description:
      'Override the auto-derived slug. Lowercase letters, digits and dashes.',
  })
  @IsOptional()
  @IsString()
  @Matches(/^[a-z0-9][a-z0-9-]*$/)
  name?: string;

  @ApiPropertyOptional({
    description:
      'If true and a skill with the same slug already exists, fully replace it instead of returning 409.',
  })
  @IsOptional()
  @IsBoolean()
  overwrite?: boolean;
}

export class ImportSkillUrlDto {
  @ApiProperty({
    description:
      'GitHub address, https only — folder (tree/<sha>/<path>) or file (blob/<sha>/<path>). The folder must contain a SKILL.md or README.md.',
    example:
      'https://github.com/supabase/agent-skills/tree/main/skills/supabase-postgres-best-practices',
  })
  @IsString()
  @IsUrl({ require_protocol: true })
  url: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @Matches(/^[a-z0-9][a-z0-9-]*$/)
  name?: string;

  @ApiPropertyOptional({
    description:
      'If true and a skill with the same slug already exists, fully replace it instead of returning 409.',
  })
  @IsOptional()
  @IsBoolean()
  overwrite?: boolean;
}
