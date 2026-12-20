import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString, Matches } from 'class-validator';

/**
 * Body of `POST /share/visitor` (RANCH-79). Everything a visitor holds
 * travels here, in the body: the link's token, the proof and the old id are
 * each a key to something, and a query string lands in access logs and
 * Referer headers. The shapes are checked up front, so a malformed value is
 * a 400 before any lookup.
 */
export class ShareVisitorRequestDto {
  @ApiProperty({
    description:
      'The share token from the link (`sl_` + 43 url-safe characters).',
    pattern: '^sl_[A-Za-z0-9_-]{43}$',
    example: 'sl_mCV1jC5G3nre2dz7hEx7Y8PnbwfyZTVaTKJ8L2SAaDU',
  })
  @IsString()
  @Matches(/^sl_[A-Za-z0-9_-]{43}$/)
  token: string;

  @ApiProperty({
    description:
      "The visitor's proof: a random value the browser made and keeps, 22 " +
      'to 64 url-safe characters. The same value is sent as ' +
      '`X-Share-Visitor` on the chat routes and as `shareVisitor` in the ' +
      'socket handshake. Only a hash of it is stored.',
    pattern: '^[A-Za-z0-9_-]{22,64}$',
    example: 'q7ZrV0mJ4xw2Lk9sT1uYb3',
  })
  @IsString()
  @Matches(/^[A-Za-z0-9_-]{22,64}$/)
  proof: string;

  @ApiPropertyOptional({
    description:
      'The id this browser kept before visitors had a proof, when it has ' +
      'one. If it names a conversation of the agent, that conversation is ' +
      'given to the proof and the id opens nothing afterwards. Accepted ' +
      'for a limited number of days after the release that introduced ' +
      'the proof.',
    pattern: '^[A-Za-z0-9_-]{1,64}$',
    example: 'Xk3nP8vQ2wLr5tYb7uZc9d',
  })
  @IsOptional()
  @IsString()
  @Matches(/^[A-Za-z0-9_-]{1,64}$/)
  legacyId?: string;
}

/** Which conversation the visitor's proof opens. */
export class ShareVisitorDto {
  @ApiProperty({
    description:
      "The visible name of the visitor's conversation with the agent: the " +
      'chat channel, as the chat list and the transcript routes name it. ' +
      'It is a name and not a key: presenting it opens nothing.',
    example: 'share-b0Xw5Jr2mT8qLz4nV6yKpA',
  })
  conversation: string;
}
