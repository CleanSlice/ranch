import type { IAgentData } from '#agent/domain';
import type { ITemplateData } from '#template/domain';
import type { IRancherGateway } from './rancher.gateway';
import type { IAssistantSettingDrift, IRancherStatus } from './rancher.types';

/** Domain service for the Rancher bootstrap status. */
export class RancherService {
  constructor(private gateway: IRancherGateway) {}

  status(): Promise<IRancherStatus | null> {
    return this.gateway.status();
  }

  ensureTemplate(): Promise<ITemplateData> {
    return this.gateway.ensureTemplate();
  }

  createAgent(): Promise<IAgentData> {
    return this.gateway.createAgent();
  }

  settingsDrift(): Promise<IAssistantSettingDrift[]> {
    return this.gateway.settingsDrift();
  }

  applySettings(shown: IAssistantSettingDrift[]): Promise<string[]> {
    return this.gateway.applySettings(shown);
  }
}
