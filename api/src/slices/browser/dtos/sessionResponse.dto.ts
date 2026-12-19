import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { BrowserSessionStatusTypes } from '../domain';

export class BrowserSessionDto {
  @ApiProperty({ example: 'browser-7b8c2e22-...' })
  id: string;

  @ApiProperty()
  userId: string;

  @ApiProperty({ example: 'instagram:miybot' })
  accountKey: string;

  @ApiProperty({ enum: BrowserSessionStatusTypes })
  status: BrowserSessionStatusTypes;

  @ApiProperty()
  lastUsedAt: Date;

  @ApiProperty()
  createdAt: Date;

  @ApiProperty()
  updatedAt: Date;
}

/**
 * What the console routes answer an open and a reset with (RANCH-79): the
 * session and the view link. The control address is not part of it.
 */
export class BrowserSessionViewDto {
  @ApiProperty({ type: BrowserSessionDto })
  session: BrowserSessionDto;

  @ApiPropertyOptional({
    description:
      'Live VNC URL (signed JWT, 15 min TTL). Send to the end user when they need to finish a 2FA/CAPTCHA flow manually.',
    nullable: true,
  })
  vncUrl: string | null;
}

/** The runtime's door only (`browser/internal/sessions`). */
export class BrowserSessionConnectionDto {
  @ApiProperty({ type: BrowserSessionDto })
  session: BrowserSessionDto;

  @ApiProperty({
    description:
      'CDP WebSocket URL. Carries the launch payload and the pool token: returned to the agent runtime on the internal route and to nobody else.',
  })
  cdpUrl: string;

  @ApiPropertyOptional({
    description:
      'Live VNC URL (signed JWT, 15 min TTL). Send to the end user when they need to finish a 2FA/CAPTCHA flow manually.',
    nullable: true,
  })
  vncUrl: string | null;
}
