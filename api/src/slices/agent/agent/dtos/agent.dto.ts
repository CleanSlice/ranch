import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

/** The account that created an agent, as an Owner or Admin reads it. */
export class AgentCreatorDto {
  @ApiProperty({
    description: 'User id of the account that created the agent.',
  })
  id: string;

  @ApiProperty({
    nullable: true,
    type: String,
    description: 'Null when the account has been removed.',
  })
  name: string | null;

  @ApiProperty({
    nullable: true,
    type: String,
    description: 'Null when the account has been removed.',
  })
  email: string | null;
}

export class AgentDto {
  @ApiProperty()
  id: string;

  @ApiProperty()
  name: string;

  @ApiProperty()
  templateId: string;

  @ApiPropertyOptional({ nullable: true })
  llmCredentialId: string | null;

  @ApiProperty({
    enum: [
      'pending',
      'deploying',
      'running',
      'failed',
      'stopped',
      'unreachable',
    ],
  })
  status: string;

  @ApiProperty({
    nullable: true,
    type: String,
    description:
      'Human-readable reason accompanying status=\'failed\' or \'unreachable\' (e.g. "startup did not produce a running agent within 5 minutes", "ImagePullBackOff", "pod is running but the runtime never connected to the bridle hub…"). Also set during \'deploying\' when bridle integration settings are empty. Null otherwise.',
  })
  statusReason: string | null;

  @ApiProperty({
    nullable: true,
    enum: ['connecting', 'limited'],
    description:
      "One word on the agent's tool servers, from its running runtime: `connecting` — it has just started and is still reaching some of them; `limited` — it runs without some of them; null — nothing to say (all connected, no runtime on the hub, or a runtime that does not report). Never which server or why: a person who manages the agent reads that from GET /agents/:id/tool-state.",
  })
  toolState?: 'connecting' | 'limited' | null;

  @ApiProperty({ nullable: true })
  workflowId: string | null;

  @ApiProperty({
    nullable: true,
    type: String,
    description:
      'When this agent was first successfully deployed. Null ⇒ the agent has never been deployed.',
  })
  firstDeployedAt: Date | null;

  @ApiProperty({
    nullable: true,
    type: String,
    description:
      'When the current/last deploy was started. Anchor of the server-side deploy grace window.',
  })
  lastDeployStartedAt: Date | null;

  @ApiProperty({
    nullable: true,
    enum: ['initial', 'start', 'restart'],
    description:
      "Why the current/last deploy ran: 'initial' = first-ever start, 'start' = a later start of an agent that held no instance (stopped or failed), 'restart' = a deploy that replaces a live instance (restart, config-change redeploy). Null only for agents never deployed since this field existed.",
  })
  launchContext: 'initial' | 'start' | 'restart' | null;

  @ApiProperty({
    nullable: true,
    type: String,
    description:
      'When the running pod last pulled its working copy of the agent files ' +
      'from S3 (recorded at runtime boot). Null ⇒ agent not restarted since ' +
      'this field shipped. Files-tab freshness hint + sync-conflict baseline.',
  })
  lastPullAt: Date | null;

  @ApiProperty({
    nullable: true,
    type: String,
    description:
      'When the last successful Sync push completed. Null ⇒ never synced ' +
      'since this field shipped.',
  })
  lastSyncAt: Date | null;

  @ApiProperty()
  config: Record<string, unknown>;

  @ApiProperty()
  resources: { cpu: string; memory: string };

  @ApiProperty({
    description:
      'When true, the agent runtime emits prompt-debug snapshots to admin clients via the bridle hub.',
  })
  debugEnabled: boolean;

  @ApiProperty({
    description:
      'When true, visitors on an allowed origin talk to the agent without signing in, and it is listed by GET /agents/public. The landing page shows only the featured one (isFeatured).',
  })
  isPublic: boolean;

  @ApiProperty({
    description:
      'When true, this is the agent the landing page shows in its demo panel. At most one agent has it, and only a public one (RANCH-53).',
  })
  isFeatured: boolean;

  @ApiProperty({
    description:
      'Pinned by the caller: when true, the agent is kept at the top of the caller’s own agent lists. Personal (PUT / DELETE /agents/:id/pin); false for a caller that is not a person.',
  })
  pinned: boolean;

  @ApiProperty({
    type: [String],
    description:
      'Origins (scheme + host + port) authorized to open browser WebSockets to this bot without a JWT. Only consulted when isPublic=true.',
    example: ['https://bridle.cleanslice.org', 'http://localhost:5173'],
  })
  allowedOrigins: string[];

  @ApiProperty({ type: [String] })
  knowledgeIds: string[];

  @ApiProperty()
  isAdmin: boolean;

  @ApiProperty({
    nullable: true,
    type: AgentCreatorDto,
    description:
      'Who created the agent (CLEAN-232). Resolved for an Owner or Admin reader only: `{ id, name, email }`, with null `name` and `email` when that account has since been removed. Null when nobody is recorded (the agent is older than the field, or a trusted party created it) and always null for a User reader and on the public routes.',
  })
  createdBy: AgentCreatorDto | null;

  @ApiProperty({
    description:
      'True when the caller is the recorded creator of the agent (CLEAN-259). For every reader, a User included: it says nothing about anybody else. False when nobody is recorded, for a caller that is not a person, and on the public routes.',
  })
  createdByMe: boolean;

  @ApiProperty({
    type: [String],
    description:
      'What the agent’s runtime said it can do when it last connected to the hub with its own token (RANCH-126). A closed list of one name: `messenger_access`, the runtime takes a code from a person Ranch signed in and asks the hub before it answers a messenger message. Kept while the agent is stopped; empty for a runtime that names nothing. For every reader.',
    example: ['messenger_access'],
  })
  runtimeCapabilities: string[];

  @ApiProperty()
  createdAt: Date;

  @ApiProperty()
  updatedAt: Date;
}
