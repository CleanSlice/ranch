import { IUserData, ICreateUserData, IUpdateUserData } from './user.types';

export interface IUserCreateOptions {
  /**
   * Runs inside the transaction that creates the account, before it
   * commits (`tx` is that transaction's client): whatever it writes exists
   * from the same moment as the account, and a failure undoes both. How a
   * limited Admin's new account gets its creator's ceiling (RANCH-8).
   */
  within?: (tx: unknown, user: IUserData) => Promise<unknown>;
}

export abstract class IUserGateway {
  abstract findAll(): Promise<IUserData[]>;
  abstract findById(id: string): Promise<IUserData | null>;
  abstract create(
    data: ICreateUserData,
    opts?: IUserCreateOptions,
  ): Promise<IUserData>;
  abstract update(id: string, data: IUpdateUserData): Promise<IUserData>;
  abstract delete(id: string): Promise<void>;
}
