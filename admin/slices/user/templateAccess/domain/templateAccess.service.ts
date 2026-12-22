import type { ITemplateAccessGateway } from './templateAccess.gateway';
import type {
  ISetTemplateAccessInput,
  ITemplateAccessData,
} from './templateAccess.types';

export class TemplateAccessService {
  constructor(private gateway: ITemplateAccessGateway) {}

  get(userId: string): Promise<ITemplateAccessData> {
    return this.gateway.get(userId);
  }

  set(userId: string, input: ISetTemplateAccessInput): Promise<ITemplateAccessData> {
    return this.gateway.set(userId, input);
  }
}
