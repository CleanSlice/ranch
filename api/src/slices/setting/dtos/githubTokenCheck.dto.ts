import { ApiProperty } from '@nestjs/swagger';

export class GithubRateLimitDto {
  @ApiProperty() remaining: number;
  @ApiProperty() limit: number;
  @ApiProperty({ description: 'ISO time the window resets.' })
  resetAt: string;
}

/**
 * What GitHub said about the stored `integrations.github_pat` (CLEAN-275):
 * the account and the scopes, never the token.
 */
export class GithubTokenCheckDto {
  @ApiProperty() ok: boolean;

  @ApiProperty({
    description: 'GitHub’s HTTP status; 0 when no request was made.',
  })
  status: number;

  @ApiProperty({ type: String, nullable: true }) login: string | null;
  @ApiProperty({ type: String, nullable: true }) name: string | null;
  @ApiProperty({ type: String, nullable: true }) type: string | null;

  @ApiProperty({
    type: [String],
    description: 'Classic tokens list their scopes; fine-grained ones none.',
  })
  scopes: string[];

  @ApiProperty({ type: GithubRateLimitDto, nullable: true })
  rateLimit: GithubRateLimitDto | null;

  @ApiProperty({
    type: Boolean,
    nullable: true,
    description:
      'Whether integrations.github_username names the token’s account; null when either is unknown.',
  })
  usernameMatches: boolean | null;

  @ApiProperty({ type: String, nullable: true }) error: string | null;
}
