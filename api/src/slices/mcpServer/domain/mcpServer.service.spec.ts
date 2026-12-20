import { BadRequestException } from '@nestjs/common';
import { McpServerService } from './mcpServer.service';
import type { IMcpServerGateway } from './mcpServer.gateway';
import type { IMcpServerData } from './mcpServer.types';
import {
  OUTSIDE_ADDRESS_REFUSED,
  outsideAddressServiceFor,
} from '#/setup/outsideAddress';

/**
 * RANCH-79, K7. An address that came out of a template manifest is somebody
 * else's word, not one a person here typed: it is judged without the Owner's
 * internal host list. The route and the tools are covered beside them.
 */
function harness(internalHosts: string[]) {
  const create = jest.fn((data: unknown) =>
    Promise.resolve(data as IMcpServerData),
  );
  const service = new McpServerService(
    { create } as unknown as IMcpServerGateway,
    outsideAddressServiceFor({ internalHosts }),
  );
  return { service, create };
}

describe('McpServerService — an address a manifest names', () => {
  const INSIDE = 'http://tools.platform.svc.cluster.local/mcp';

  it('is not stored on the strength of the list', async () => {
    const { service, create } = harness(['tools.platform.svc.cluster.local']);

    const error = await service
      .create({ name: 'Inside', url: INSIDE }, { announced: true })
      .then(
        () => null,
        (e: unknown) => e,
      );

    expect(error).toBeInstanceOf(BadRequestException);
    expect((error as BadRequestException).getResponse()).toMatchObject({
      code: OUTSIDE_ADDRESS_REFUSED,
    });
    expect(create).not.toHaveBeenCalled();
  });

  it('is stored when it is public https', async () => {
    const { service, create } = harness([]);

    await service.create(
      { name: 'Tickets', url: 'https://tools.example.com/mcp' },
      { announced: true },
    );

    expect(create).toHaveBeenCalledTimes(1);
  });

  it('the same address typed by a person keeps the list', async () => {
    const { service, create } = harness(['tools.platform.svc.cluster.local']);

    await service.create({ name: 'Inside', url: INSIDE });

    expect(create).toHaveBeenCalledTimes(1);
  });
});
