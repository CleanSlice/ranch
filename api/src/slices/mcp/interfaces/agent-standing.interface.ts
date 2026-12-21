/**
 * What an agent is today (RANCH-79).
 *
 * An agent's token is issued at deploy and lives for a year. It used to
 * carry the role Owner when the agent was the Ranch assistant, and the tools
 * read that role: an agent the Owner demoted, replaced or deleted kept the
 * Owner's standing for as long as its old token verified.
 *
 * So the standing is a fact about the agent's row at the moment of the call,
 * which the agent slice knows. The MCP handler asks it once per tools/list
 * and tools/call through this token and notes the answer on the call's view,
 * where `tokenLevel` (`#/mcp/tooling`) reads it. The mcp slice does not
 * import the agent slice, and no tool asks again.
 *
 * `null` means there is no such row: the agent was deleted. That is not an
 * ordinary agent's standing, it is none, and the call is refused.
 *
 * A missing resolver, or one that throws, leaves the caller an ordinary
 * agent: the failure can take the assistant's power away for one call and
 * can never hand it out.
 */
export const AGENT_STANDING_RESOLVER = Symbol('AGENT_STANDING_RESOLVER');

export type AgentRowStandingTypes = 'assistant' | 'agent';

export interface IAgentStandingResolver {
  /**
   * One read of the agent's row by id. `issuedAt` is the token's `iat`, in
   * seconds: the row alone made every token of an agent an assistant's token
   * the moment it was promoted, the ones printed while it was an ordinary
   * agent included. A token older than the promotion is an ordinary agent's.
   */
  standingOf(
    agentId: string,
    issuedAt?: number,
  ): Promise<AgentRowStandingTypes | null>;
}
