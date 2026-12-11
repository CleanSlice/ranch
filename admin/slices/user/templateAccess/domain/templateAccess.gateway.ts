import type {
  ISetTemplateAccessInput,
  ITemplateAccessData,
} from './templateAccess.types';

export abstract class ITemplateAccessGateway {
  abstract get(userId: string): Promise<ITemplateAccessData>;
  abstract set(
    userId: string,
    input: ISetTemplateAccessInput,
  ): Promise<ITemplateAccessData>;
}
