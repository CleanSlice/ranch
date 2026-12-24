import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsInt, IsOptional, IsString, MaxLength } from 'class-validator';

export class CreateChatFeedbackDto {
  @ApiProperty({ description: 'Event.id of the rated assistant message' })
  @IsString()
  messageId: string;

  @ApiProperty({ enum: [1, -1], description: '1 = 👍, -1 = 👎' })
  @IsInt()
  @IsIn([1, -1])
  rating: number;

  @ApiPropertyOptional({
    maxLength: 1000,
    description:
      'What was wrong, in the person’s words (RANCH-110). Whoever may read the conversation sees it. Left out, an earlier comment is removed.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  comment?: string;
}

export class ChatFeedbackDto {
  @ApiProperty() id: string;
  @ApiProperty() messageId: string;
  @ApiProperty({ enum: [1, -1] }) rating: number;
  @ApiPropertyOptional({ nullable: true }) comment: string | null;
  @ApiProperty({ example: 'admin' }) source: string;
  @ApiPropertyOptional({ nullable: true }) authorId: string | null;
  @ApiProperty() createdAt: Date;
}
