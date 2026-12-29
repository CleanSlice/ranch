import { Observable } from 'rxjs';
import {
  IAgentMetrics,
  IAgentPodEvent,
  IAgentPodStatus,
  IClusterCapacity,
} from './pod.types';

export abstract class IPodGateway {
  abstract delete(agentId: string): Promise<void>;
  abstract list(): Promise<IAgentPodStatus[]>;
  abstract events$(): Observable<IAgentPodEvent>;
  /** Reads the pod list again; false when it could not be read. */
  abstract resync(): Promise<boolean>;
  abstract getMetrics(agentId: string): Promise<IAgentMetrics | null>;
  abstract getClusterCapacity(): Promise<IClusterCapacity | null>;
}
