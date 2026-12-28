import type { Request } from 'express';
import type { McpRegistryService } from '#/mcp/services/mcp-registry.service';
import type { ToolCatalogService } from '#/mcp/services/tool-catalog.service';
import type { ISettingGateway } from '#/setting/domain/setting.gateway';
import {
  HIDDEN_TOOLS_TRUSTED_MS,
  HiddenToolsService,
  hiddenToolNames,
} from './hiddenTools';

/**
 * A built-in an operator had switched off stays off for agents after its row
 * is retired (RANCH-120). The list is one setting; these pin who it narrows
 * and what an empty or broken value means.
 */
const REGISTERED = ['list_agents', 'query_attachment', 'query_knowledge'];

const agent = { user: { sub: 'agent:agent-1' } } as unknown as Request;
const assistant = {
  user: { sub: 'agent:agent-rancher', roles: ['owner'] },
} as unknown as Request;
const person = {
  user: { sub: 'user-1', roles: ['admin'] },
} as unknown as Request;

function build(stored: unknown) {
  const state = { value: stored, reads: 0 };
  const upsert = jest.fn(
    (_group: string, _name: string, data: { value: unknown }) => {
      state.value = data.value;
      return Promise.resolve({});
    },
  );
  const settings = {
    findByKey: () => {
      state.reads += 1;
      return Promise.resolve(
        state.value === undefined ? null : { value: state.value },
      );
    },
    upsert,
  } as unknown as ISettingGateway;
  const registry = {
    getTools: () => REGISTERED.map((name) => ({ metadata: { name } })),
  } as unknown as McpRegistryService;
  const addPolicy = jest.fn();
  const service = new HiddenToolsService(settings, registry, {
    addPolicy,
  } as unknown as ToolCatalogService);
  return { service, state, upsert, addPolicy };
}

describe('hiddenToolNames', () => {
  it('reads an array and the JSON text of one', () => {
    expect(hiddenToolNames(['b', 'a'])).toEqual(['a', 'b']);
    expect(hiddenToolNames('["query_attachment"]')).toEqual([
      'query_attachment',
    ]);
  });

  it('reads anything else as nothing hidden', () => {
    for (const value of [undefined, null, '', 'not json', '{"a":1}', 7]) {
      expect(hiddenToolNames(value)).toEqual([]);
    }
  });

  it('drops what is not a name, and repeats', () => {
    expect(hiddenToolNames(['a', ' a ', '', 3, null])).toEqual(['a']);
  });
});

describe('HiddenToolsService', () => {
  it('registers itself on the catalogue at start', () => {
    const { service, addPolicy } = build(undefined);
    service.onModuleInit();

    expect(addPolicy).toHaveBeenCalledWith(service);
  });

  it('hides nothing when the setting is absent or empty', async () => {
    expect(await build(undefined).service.allowedToolsFor(agent)).toBeNull();
    expect(await build([]).service.allowedToolsFor(agent)).toBeNull();
  });

  it('takes exactly the listed names away from an agent', async () => {
    const allowed = await build(['query_attachment']).service.allowedToolsFor(
      agent,
    );

    expect([...(allowed ?? [])].sort()).toEqual([
      'list_agents',
      'query_knowledge',
    ]);
  });

  it('takes them away from the Ranch assistant as well', async () => {
    const allowed = await build(['query_attachment']).service.allowedToolsFor(
      assistant,
    );

    expect(allowed?.has('query_attachment')).toBe(false);
  });

  it('narrows nothing for a person’s own token', async () => {
    const { service, state } = build(['query_attachment']);

    expect(await service.allowedToolsFor(person)).toBeNull();
    // Not an agent: the list is not even read.
    expect(state.reads).toBe(0);
  });

  it('adds names to what is stored, once each', async () => {
    const { service, upsert } = build(['query_attachment']);
    await service.hide(['query_knowledge', 'query_attachment']);

    expect(upsert).toHaveBeenCalledWith('agent_defaults', 'hidden_tools', {
      valueType: 'json',
      value: ['query_attachment', 'query_knowledge'],
    });
  });

  it('trusts a read for a minute, and reads again after a write', async () => {
    const { service, state } = build(['query_attachment']);
    await service.names(1_000);
    await service.names(1_000 + HIDDEN_TOOLS_TRUSTED_MS - 1);
    expect(state.reads).toBe(1);

    await service.names(1_000 + HIDDEN_TOOLS_TRUSTED_MS);
    expect(state.reads).toBe(2);

    await service.hide(['query_knowledge']);
    expect(await service.names(1_000 + HIDDEN_TOOLS_TRUSTED_MS)).toEqual([
      'query_attachment',
      'query_knowledge',
    ]);
  });

  it('throws when the list cannot be read, so the catalogue offers nothing', async () => {
    const service = new HiddenToolsService(
      {
        findByKey: () => Promise.reject(new Error('database is away')),
      } as unknown as ISettingGateway,
      { getTools: () => [] } as unknown as McpRegistryService,
      { addPolicy: jest.fn() } as unknown as ToolCatalogService,
    );

    await expect(service.allowedToolsFor(agent)).rejects.toThrow();
  });
});
