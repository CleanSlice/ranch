import type { IAgentGateway } from './agent.gateway';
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
 * Domain service for agents. Exposes the CRUD + restart use-cases; the store
 * layers reactive list/current state and loading/error flags on top.
 */
export class AgentService {
  constructor(private gateway: IAgentGateway) {}

  findAll(): Promise<IAgentData[]> {
    return this.gateway.findAll();
  }

  findPublic(): Promise<IAgentData[]> {
    return this.gateway.findPublic();
  }

  findById(id: string): Promise<IAgentData | null> {
    return this.gateway.findById(id);
  }

  create(input: IAgentCreateInput): Promise<IAgentData | null> {
    return this.gateway.create(input);
  }

  update(id: string, input: IAgentUpdateInput): Promise<IAgentData | null> {
    return this.gateway.update(id, input);
  }

  setPinned(id: string, pinned: boolean): Promise<void> {
    return this.gateway.setPinned(id, pinned);
  }

  remove(id: string): Promise<void> {
    return this.gateway.remove(id);
  }

  restart(id: string): Promise<IAgentData | null> {
    return this.gateway.restart(id);
  }

  stop(id: string): Promise<IAgentData | null> {
    return this.gateway.stop(id);
  }

  start(id: string): Promise<IAgentData | null> {
    return this.gateway.start(id);
  }

  getLinks(): Promise<IAgentLinkData[]> {
    return this.gateway.getLinks();
  }

  getLimitsEnabled(id: string): Promise<boolean | null> {
    return this.gateway.getLimitsEnabled(id);
  }

  getExampleQuestions(id: string): Promise<string[] | null> {
    return this.gateway.getExampleQuestions(id);
  }

  getToolState(id: string): Promise<IAgentToolState | null> {
    return this.gateway.getToolState(id);
  }

  getOffer(): Promise<IAgentOffer> {
    return this.gateway.getOffer();
  }

  // The name is trimmed here as the API trims it, so the clash and the
  // length the person is told about are the ones the server checks.
  createMine(input: IAgentCreateMineInput): Promise<IAgentData | null> {
    return this.gateway.createMine({
      templateId: input.templateId,
      name: input.name.trim(),
    });
  }

  listIdentity(id: string): Promise<IIdentityFile[]> {
    return this.gateway.listIdentity(id);
  }

  saveIdentity(
    id: string,
    name: IdentityFileName,
    content: string,
    ifUnmodifiedSince: string | null,
  ): Promise<IIdentityFile> {
    return this.gateway.saveIdentity(id, name, content, ifUnmodifiedSince);
  }
}
