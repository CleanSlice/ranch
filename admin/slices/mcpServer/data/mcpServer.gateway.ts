import { McpServersService } from '#api/data';
import { BaseGateway } from '#common/data/BaseGateway';
import { unwrapEnvelope } from '#common/data/unwrapEnvelope';
import { throwIfReadFailed } from '#common/data/readOrThrow';
import { IMcpServerGateway } from '../domain/mcpServer.gateway';
import type {
  ICreateMcpServerData,
  IMcpServerData,
  IMcpToolSummary,
  IUpdateMcpServerData,
} from '../domain/mcpServer.types';
import { McpServerMapper } from './mcpServer.mapper';
import { throwIfMcpServerRefused } from './mcpServerRefusal';

export class McpServerGateway extends BaseGateway implements IMcpServerGateway {
  private mapper = new McpServerMapper();

  findAll(): Promise<IMcpServerData[]> {
    return this.execute(async () => {
      const res = await McpServersService.mcpServerControllerFindAll();
      throwIfReadFailed(res, 'MCP servers');
      return this.mapper.toList(unwrapEnvelope(res.data));
    });
  }

  listTools(): Promise<IMcpToolSummary[]> {
    return this.execute(async () => {
      const res = await McpServersService.mcpServerControllerListTools();
      const raw = unwrapEnvelope(res.data);
      return (Array.isArray(raw) ? raw : [])
        .map((o) => o as Record<string, unknown>)
        .filter((o) => typeof o.name === 'string')
        .map((o) => ({
          name: o.name as string,
          topic: typeof o.topic === 'string' ? o.topic : null,
          title: typeof o.title === 'string' ? o.title : null,
          description: typeof o.description === 'string' ? o.description : '',
        }));
    });
  }

  findById(id: string): Promise<IMcpServerData | null> {
    return this.execute(async () => {
      const res = await McpServersService.mcpServerControllerFindById({
        path: { id },
      });
      throwIfReadFailed(res, 'This MCP server', { allowNotFound: true });
      return this.mapper.toEntity(unwrapEnvelope(res.data));
    });
  }

  create(input: ICreateMcpServerData): Promise<IMcpServerData> {
    return this.execute(async () => {
      const res = await McpServersService.mcpServerControllerCreate({
        body: this.mapper.toCreateDto(input),
      });
      throwIfMcpServerRefused(res, 'Creating the MCP server');
      return this.entityOrThrow(res.data, 'MCP server create');
    });
  }

  update(id: string, input: IUpdateMcpServerData): Promise<IMcpServerData> {
    return this.execute(async () => {
      const res = await McpServersService.mcpServerControllerUpdate({
        path: { id },
        body: this.mapper.toUpdateDto(input),
      });
      throwIfMcpServerRefused(res, 'Saving the MCP server');
      return this.entityOrThrow(res.data, 'MCP server update');
    });
  }

  remove(id: string): Promise<void> {
    return this.execute(async () => {
      await McpServersService.mcpServerControllerRemove({ path: { id } });
    });
  }

  private entityOrThrow(data: unknown, action: string): IMcpServerData {
    const entity = this.mapper.toEntity(unwrapEnvelope(data));
    if (!entity) throw new Error(`${action} returned no data`);
    return entity;
  }
}
