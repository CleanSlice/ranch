import type { IAgentGateway } from './agent.gateway';
import type {
  IAgentBuiltFrom,
  IAgentData,
  IAgentEnvVar,
  IAgentLogSummary,
  IAgentMetrics,
  IClusterCapacityData,
  ICreateAgentData,
  IUpdateAgentData,
} from './agent.types';
import type { IAgentToolState } from './agentStatus.types';

/**
 * Domain service for admin agent management. Exposes the CRUD + lifecycle
 * (restart/stop/start) + introspection (logs/env/metrics) use-cases; the store
 * layers the reactive agent list, optimistic status flips, and the localStorage
 * restart flags on top.
 */
export class AgentService {
  constructor(private gateway: IAgentGateway) {}

  findAll(): Promise<IAgentData[]> {
    return this.gateway.findAll();
  }

  findById(id: string): Promise<IAgentData | null> {
    return this.gateway.findById(id);
  }

  findAdmin(): Promise<IAgentData | null> {
    return this.gateway.findAdmin();
  }

  create(input: ICreateAgentData): Promise<IAgentData> {
    return this.gateway.create(input);
  }

  update(id: string, input: IUpdateAgentData): Promise<IAgentData> {
    return this.gateway.update(id, input);
  }

  setPinned(id: string, pinned: boolean): Promise<void> {
    return this.gateway.setPinned(id, pinned);
  }

  restart(id: string): Promise<IAgentData> {
    return this.gateway.restart(id);
  }

  stop(id: string): Promise<IAgentData> {
    return this.gateway.stop(id);
  }

  start(id: string): Promise<IAgentData> {
    return this.gateway.start(id);
  }

  remove(id: string, wipeS3: boolean): Promise<void> {
    return this.gateway.remove(id, wipeS3);
  }

  builtFrom(id: string): Promise<IAgentBuiltFrom> {
    return this.gateway.builtFrom(id);
  }

  promoteAdmin(id: string, fingerprint: string): Promise<IAgentData> {
    return this.gateway.promoteAdmin(id, fingerprint);
  }

  demoteAdmin(id: string): Promise<IAgentData> {
    return this.gateway.demoteAdmin(id);
  }

  logs(id: string): Promise<string> {
    return this.gateway.logs(id);
  }

  logSummary(id: string): Promise<IAgentLogSummary> {
    return this.gateway.logSummary(id);
  }

  env(id: string): Promise<IAgentEnvVar[]> {
    return this.gateway.env(id);
  }

  metrics(id: string): Promise<IAgentMetrics | null> {
    return this.gateway.metrics(id);
  }

  exampleQuestions(id: string): Promise<string[]> {
    return this.gateway.exampleQuestions(id);
  }

  toolState(id: string): Promise<IAgentToolState | null> {
    return this.gateway.toolState(id);
  }

  capacity(): Promise<IClusterCapacityData | null> {
    return this.gateway.capacity();
  }
}
