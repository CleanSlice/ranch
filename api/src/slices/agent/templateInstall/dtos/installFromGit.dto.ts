import { ApiProperty } from '@nestjs/swagger';
import {
  IsIn,
  IsObject,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';

export class InstallFromGitDto {
  @ApiProperty({
    description:
      'Address of the repository: https, without a user name or a ' +
      'password, on a public host or on one the Owner listed under ' +
      'Settings → Internal hosts. A refused address is a 400 with code ' +
      'OUTSIDE_ADDRESS_REFUSED and a sentence saying why. ssh addresses ' +
      '(git@host:…, ssh://…) are accepted only by a run from source.',
    example: 'https://github.com/CleanSlice/agent-templates.git',
  })
  @IsString()
  @MaxLength(1000)
  gitUrl!: string;

  @ApiProperty({
    description:
      'Optional ref — branch, tag, or short SHA. Defaults to the remote default branch.',
    required: false,
    example: 'main',
  })
  @IsString()
  @IsOptional()
  @MaxLength(100)
  gitRef?: string;

  @ApiProperty({
    description:
      'Operator-supplied params (e.g. {"language":"ru"}). Validated against the manifest at install time.',
    required: false,
    additionalProperties: true,
  })
  @IsObject()
  @IsOptional()
  params?: Record<string, string | number | boolean>;

  @ApiProperty({
    description:
      'Operator-supplied secrets (e.g. {"MCP_RANCH_AUTH":"sk-..."}). Used to resolve $secret:NAME references in the manifest at install time (currently for mcp[].authValue). Never echoed back.',
    required: false,
    additionalProperties: true,
  })
  @IsObject()
  @IsOptional()
  secrets?: Record<string, string>;

  @ApiProperty({
    description:
      'Who sees the installed template (RANCH-61): private (the default), admins or users. Ignored on an upgrade, which keeps the audience it has.',
    required: false,
    enum: ['private', 'admins', 'users'],
  })
  @IsOptional()
  @IsIn(['private', 'admins', 'users'])
  audience?: 'private' | 'admins' | 'users';
}
