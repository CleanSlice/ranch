import type {
  IAgentCreateInput,
  IAgentCreateMineInput,
  IAgentData,
  IAgentOffer,
  IAgentLinkData,
  IAgentToolState,
  IAgentUpdateInput,
  IIdentityFile,
  IdentityFileName,
} from './agent.types';

/**
 * Contract for the agents API. Implemented by `AgentGateway` in the data layer;
 * the service and store depend only on this abstraction.
 */
export abstract class IAgentGateway {
  abstract findAll(): Promise<IAgentData[]>;
  abstract findPublic(): Promise<IAgentData[]>;
  abstract findById(id: string): Promise<IAgentData | null>;
  abstract create(input: IAgentCreateInput): Promise<IAgentData | null>;
  abstract update(
    id: string,
    input: IAgentUpdateInput,
  ): Promise<IAgentData | null>;
  /**
   * Pin or unpin the agent for the signed-in account (CLEAN-231). Idempotent
   * on the server; throws when it refuses, so the store can roll back.
   */
  abstract setPinned(id: string, pinned: boolean): Promise<void>;
  abstract remove(id: string): Promise<void>;
  abstract restart(id: string): Promise<IAgentData | null>;
  abstract stop(id: string): Promise<IAgentData | null>;
  abstract start(id: string): Promise<IAgentData | null>;
  abstract getLinks(): Promise<IAgentLinkData[]>;
  /**
   * Whether the agent has at least one request limit (CLEAN-224). The one
   * fact about limits this console is given: the numbers, the usage and the
   * form live in the admin console. Null when the API gave no answer.
   */
  abstract getLimitsEnabled(id: string): Promise<boolean | null>;
  /**
   * What the agent's empty chat offers to ask (RANCH-108), set on its
   * template. Null when the API gave no answer.
   */
  abstract getExampleQuestions(id: string): Promise<string[] | null>;
  /**
   * How the agent's tool servers stand (CLEAN-245). The API answers a
   * manager of the agent only; null is its "no report". Throws when it gave
   * no answer: a refused or unreachable read is not "no report" (RANCH-126).
   */
  abstract getToolState(id: string): Promise<IAgentToolState | null>;
  /**
   * Whether the signed-in person may create an agent of their own, and from
   * which templates (RANCH-64). Throws when the API gave no answer: a
   * refused or unreachable offer is not "nothing offered".
   */
  abstract getOffer(): Promise<IAgentOffer>;
  /**
   * Create an agent of the signed-in person's own (RANCH-64). Throws
   * `CreateMineRefused` with the server's reason when it refuses.
   */
  abstract createMine(input: IAgentCreateMineInput): Promise<IAgentData | null>;
  /** SOUL.md, USER.md, HEARTBEAT.md as the person may see them (RANCH-71). Throws on a refusal. */
  abstract listIdentity(id: string): Promise<IIdentityFile[]>;
  /**
   * Save one of them from the person's text. Throws with the server's
   * message and status (412 when it changed since `ifUnmodifiedSince`).
   */
  abstract saveIdentity(
    id: string,
    name: IdentityFileName,
    content: string,
    ifUnmodifiedSince: string | null,
  ): Promise<IIdentityFile>;
}
