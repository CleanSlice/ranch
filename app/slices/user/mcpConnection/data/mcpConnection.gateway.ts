import { McpConnectionsService } from '#api';
import { BaseGateway } from '#common/data/BaseGateway';
import { unwrapEnvelope } from '#common/data/unwrapEnvelope';
import { IMcpConnectionGateway } from '../domain/mcpConnection.gateway';
import type {
  ICreateMcpConnectionInput,
  ICreatedMcpConnection,
  IMyMcpConnections,
  ISignInInspection,
  ISignInOutcome,
  ISignInRequest,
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
      // A read that failed is not a read that found nothing.
      throwIfMcpConnectionRefused(res);
      const mine = this.mapper.toMine(unwrapEnvelope(res.data));
      // An answer without the address is not "no connections".
      if (!mine) throw new McpConnectionRefusal('', null, null);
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

  inspectSignIn(request: ISignInRequest): Promise<ISignInInspection> {
    return this.execute(async () => {
      const res = await McpConnectionsService.inspectClientSignIn({
        body: request,
      });
      throwIfMcpConnectionRefused(res);
      return this.mapper.toInspection(unwrapEnvelope(res.data));
    });
  }

  decideSignIn(
    request: ISignInRequest,
    answer: { allow: boolean; days?: number },
  ): Promise<ISignInOutcome> {
    return this.execute(async () => {
      const res = await McpConnectionsService.decideClientSignIn({
        body: { request, allow: answer.allow, days: answer.days as 30 | 90 | 365 | undefined },
      });
      throwIfMcpConnectionRefused(res);
      const outcome = this.mapper.toOutcome(unwrapEnvelope(res.data));
      // An answer that names no outcome is a failed call, not a refusal.
      if (!outcome) throw new McpConnectionRefusal('', null, null);
      return outcome;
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
}
