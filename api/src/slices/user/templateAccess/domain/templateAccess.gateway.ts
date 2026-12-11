import type { ITemplateEntry } from './templateOffer';
import type { ITemplateAccessState } from './templateAccess.types';

/** Persistence of the per-account template exceptions (RANCH-62). */
export abstract class ITemplateAccessGateway {
  abstract load(userId: string): Promise<ITemplateAccessState>;
  /** Replace every entry of the account in one transaction; returns the new state. */
  abstract save(
    userId: string,
    entries: ITemplateEntry[],
    updatedById: string | null,
  ): Promise<ITemplateAccessState>;
  /** Every account with at least one entry, with its counts per list. */
  abstract countsByUser(): Promise<
    Map<string, { added: number; removed: number }>
  >;
  abstract removeUser(userId: string): Promise<void>;
}
