import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { UserOriginTypes, UserRoleTypes } from '../domain';
import { AgentAccessSummaryDto } from '#/user/agentAccess/dtos/agentAccess.dto';

export class UserCreatorDto {
  @ApiProperty()
  id: string;

  @ApiProperty()
  name: string;
}

export class UserDto {
  @ApiProperty()
  id: string;

  @ApiProperty()
  name: string;

  @ApiProperty()
  email: string;

  @ApiProperty({
    enum: UserRoleTypes,
    enumName: 'UserRoleTypes',
    example: UserRoleTypes.User,
  })
  role: UserRoleTypes;

  @ApiProperty()
  status: string;

  @ApiProperty({
    enum: UserOriginTypes,
    enumName: 'UserOriginTypes',
    example: UserOriginTypes.Self,
    description:
      'How the account came to be (RANCH-86): `self` signed up through the app, `admin` was created by an Owner or Admin, `setup` is the Owner made by first-run setup. Accounts older than the field are `admin`, the Owner `setup`.',
  })
  origin: UserOriginTypes;

  @ApiProperty({
    type: UserCreatorDto,
    nullable: true,
    description:
      'The person who created the account. Null for a sign-up, the setup Owner, an account older than the field, a creation by a trusted party, or when the creator was removed.',
  })
  createdBy: UserCreatorDto | null;

  @ApiProperty()
  createdAt: Date;

  @ApiProperty()
  updatedAt: Date;

  @ApiPropertyOptional({
    type: AgentAccessSummaryDto,
    description:
      'What the account\u2019s agent access lists come to (CLEAN-231): the mark on the user list. The Owner is always `all`. The lists themselves are read through GET /users/:id/agent-access. Present on the /users routes only: the session routes (login, /auth/me) do not carry it.',
  })
  agentAccess?: AgentAccessSummaryDto;
}
