import { McpConnectionsService } from '#api/data';
import { BaseGateway } from '#common/data/BaseGateway';
import { unwrapEnvelope } from '#common/data/unwrapEnvelope';
import { throwIfReadFailed } from '#common/data/readOrThrow';
import { IMcpConnectionGateway } from '../domain/mcpConnection.gateway';
import type {
  ICreateMcpConnectionInput,
  ICreatedMcpConnection,
  IMcpConnectionData,
  IMyMcpConnections,
} from '../domain/mcpConnection.types';
import { McpConnectionMapper } from './mcpConnection.mapper';
import {
  McpConnectionRefusal,
  throwIfMcpConnectionRefused,
} from './mcpConnectionRefusal';

export class McpConnectionGateway
  extends BaseGateway
  implements IMcpConnectionGateway
{
  private mapper = new McpConnectionMapper();

  mine(): Promise<IMyMcpConnections> {
    return this.execute(async () => {
      const res = await McpConnectionsService.mcpConnectionControllerMine();
      throwIfReadFailed(res, 'Your connections');
      const mine = this.mapper.toMine(unwrapEnvelope(res.data));
      // An answer without the address is not "no connections".
      if (!mine) throw new Error('Your connections could not be loaded.');
      return mine;
    });
  }

  create(input: ICreateMcpConnectionInput): Promise<ICreatedMcpConnection> {
    return this.execute(async () => {
      const res = await McpConnectionsService.mcpConnectionControllerCreate({
        body: { label: input.label, days: input.days },
      });
      throwIfMcpConnectionRefused(res);
      const created = this.mapper.toCreated(unwrapEnvelope(res.data));
      // No key in the answer: there is nothing to hand over, say it failed.
      if (!created) throw new McpConnectionRefusal('', null, null);
      return created;
    });
  }

  removeMine(id: string): Promise<void> {
    return this.execute(async () => {
      const res = await McpConnectionsService.mcpConnectionControllerRemoveMine({
        path: { id },
      });
      throwIfMcpConnectionRefused(res);
    });
  }

  all(): Promise<IMcpConnectionData[]> {
    return this.execute(async () => {
      const res = await McpConnectionsService.mcpConnectionControllerAll();
      throwIfReadFailed(res, 'Connections');
      return this.mapper.toList(unwrapEnvelope(res.data));
    });
  }

  remove(id: string): Promise<void> {
    return this.execute(async () => {
      const res = await McpConnectionsService.mcpConnectionControllerRemove({
        path: { id },
      });
      throwIfMcpConnectionRefused(res);
    });
  }
}
