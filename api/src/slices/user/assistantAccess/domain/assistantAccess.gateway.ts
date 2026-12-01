import type {
  AssistantRole,
  IAssistantAccountData,
  IAssistantSettingData,
} from './assistantAccess.types';

export type IAssistantSettingWrite = Pick<
  IAssistantSettingData,
  'enabled' | 'level' | 'custom' | 'updatedById'
> & {
  /** Account rows only (RANCH-8): who stands behind the custom pick. */
  grantedById?: string | null;
};

/** The two tables behind the assistant's settings (CLEAN-240). */
export abstract class IAssistantAccessGateway {
  abstract findRole(role: AssistantRole): Promise<IAssistantSettingData | null>;

  abstract saveRole(
    role: AssistantRole,
    data: IAssistantSettingWrite,
  ): Promise<IAssistantSettingData>;

  abstract findAccount(userId: string): Promise<IAssistantAccountData | null>;

  abstract listAccounts(): Promise<IAssistantAccountData[]>;

  /**
   * `tx`: the client of a transaction already open, when the row must be
   * written with something else (an account being created, RANCH-8).
   */
  abstract saveAccount(
    userId: string,
    data: IAssistantSettingWrite,
    tx?: unknown,
  ): Promise<IAssistantAccountData>;

  /** True when there was a row to remove. */
  abstract deleteAccount(userId: string): Promise<boolean>;
}
