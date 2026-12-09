import { ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { IsBoolean, IsOptional } from 'class-validator';
import { CreateAgentDto } from './createAgent.dto';

// There is no `pinned` here (CLEAN-231): a pin is personal and is set through
// PUT / DELETE /agents/:id/pin. The update route refuses a body that still
// carries the old field instead of dropping it silently.
export class UpdateAgentDto extends PartialType(CreateAgentDto) {
  @ApiPropertyOptional({
    description:
      'Enable debug mode — emits the prompt-debug event stream and verbose ' +
      'pod logs (LOG_LEVEL=debug). The verbose-log half applies on the next ' +
      'agent restart; the prompt-debug stream flips live.',
  })
  @IsOptional()
  @IsBoolean()
  debugEnabled?: boolean;

  @ApiPropertyOptional({
    description:
      'true makes this agent the landing page’s demo agent and takes the flag off the agent that had it; false takes it off this one. Only a public agent can have it (400 FEATURED_NEEDS_PUBLIC), replacing an agent the caller cannot manage is refused (403 FEATURED_HELD_ELSEWHERE), and a save that makes the agent private clears it (RANCH-53).',
  })
  @IsOptional()
  @IsBoolean()
  isFeatured?: boolean;
}
