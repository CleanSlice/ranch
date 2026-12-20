import { IApiKeyGateway } from '../domain/apiKey.gateway';
import type { IApiKeyData, ICreateApiKeyData } from '../domain/apiKey.types';

/**
 * For specs only: the API keys in memory. A row keeps its hash beside it the
 * way the table does, and never hands it back.
 */
export class MemoryApiKeyGateway extends IApiKeyGateway {
  rows: (IApiKeyData & { keyHash: string })[] = [];

  /** Put a key in place as an earlier version would have stored it. */
  seed(row: Partial<IApiKeyData> & { id: string; createdBy: string }): void {
    this.rows.push({
      name: row.id,
      prefix: 'abcd',
      scopes: [],
      lastUsedAt: null,
      expiresAt: null,
      createdAt: new Date('2026-10-01T10:00:00.000Z'),
      keyHash: `hash-of-${row.id}`,
      ...row,
    });
  }

  findAll(): Promise<IApiKeyData[]> {
    return Promise.resolve(this.rows.map((row) => this.shown(row)));
  }

  findById(id: string): Promise<IApiKeyData | null> {
    const row = this.rows.find((r) => r.id === id);
    return Promise.resolve(row ? this.shown(row) : null);
  }

  findByHash(keyHash: string): Promise<IApiKeyData | null> {
    const row = this.rows.find((r) => r.keyHash === keyHash);
    return Promise.resolve(row ? this.shown(row) : null);
  }

  create(
    data: ICreateApiKeyData & { keyHash: string; prefix: string },
  ): Promise<IApiKeyData> {
    const row = {
      id: `apikey-${this.rows.length + 1}`,
      name: data.name,
      prefix: data.prefix,
      scopes: [...data.scopes],
      lastUsedAt: null,
      expiresAt: data.expiresAt ?? null,
      createdBy: data.createdBy,
      createdAt: new Date('2026-12-19T10:00:00.000Z'),
      keyHash: data.keyHash,
    };
    this.rows.push(row);
    return Promise.resolve(this.shown(row));
  }

  delete(id: string): Promise<void> {
    this.rows = this.rows.filter((r) => r.id !== id);
    return Promise.resolve();
  }

  touchLastUsed(): Promise<void> {
    return Promise.resolve();
  }

  private shown(row: IApiKeyData & { keyHash: string }): IApiKeyData {
    return {
      id: row.id,
      name: row.name,
      prefix: row.prefix,
      scopes: [...row.scopes],
      lastUsedAt: row.lastUsedAt,
      expiresAt: row.expiresAt,
      createdBy: row.createdBy,
      createdAt: row.createdAt,
    };
  }
}
