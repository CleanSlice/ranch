import {
  ICreateMcpConnectionData,
  IMcpConnectionData,
} from './mcpConnection.types';

export abstract class IMcpConnectionGateway {
  abstract findAll(): Promise<IMcpConnectionData[]>;
  abstract findByUser(userId: string): Promise<IMcpConnectionData[]>;
  abstract countByUser(userId: string): Promise<number>;
  abstract findById(id: string): Promise<IMcpConnectionData | null>;
  abstract findByHash(keyHash: string): Promise<IMcpConnectionData | null>;
  abstract create(data: ICreateMcpConnectionData): Promise<IMcpConnectionData>;
  abstract delete(id: string): Promise<void>;
  abstract deleteByUser(userId: string): Promise<void>;
  abstract touchLastUsed(id: string, at: Date): Promise<void>;
}
