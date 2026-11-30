// Domain types for an agent's secret store.

export type SecretProviderTypes = 'aws' | 'file';

export interface ISecretEntry {
  name: string;
  /**
   * Whether the secret holds a value. The value is write-only for everybody,
   * the Owner included (CLEAN-275): no answer carries it or any part of it.
   */
  set: boolean;
  updatedAt: string | null;
}

export interface ISecretListData {
  provider: SecretProviderTypes;
  secrets: ISecretEntry[];
}
