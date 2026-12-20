import { Injectable } from '@nestjs/common';
import {
  OutsideAddressRefused,
  OutsideAddressService,
  outsideAddressRefusal,
} from '#/setup/outsideAddress';
import { IMcpServerGateway } from './mcpServer.gateway';
import type {
  ICreateMcpServerData,
  IMcpServerData,
  IUpdateMcpServerData,
} from './mcpServer.types';

/** How a tool server address the rule refuses is reported to who gave it. */
export const TOOL_SERVER_REFUSED_PREFIX =
  'This address cannot be used for a tool server. ';

/** Where the address of a new tool server came from. */
export interface IToolServerOrigin {
  /**
   * The address was read out of a document somebody else wrote (a template
   * manifest), not typed by a person here: it is judged without the Owner's
   * internal host list.
   */
  announced?: boolean;
}

/**
 * The one write path of a tool server a person or a template registers
 * (RANCH-79, K7): the route, the tools and a template install all come
 * through here, so the address rule cannot be skipped by a third writer.
 * The seeder is not a caller: the rows it writes are this API's own, and
 * their hosts are put on the Owner's internal host list instead.
 *
 * The address is judged when it is saved, by what can be told without the
 * network: https, no credentials, not a host inside the installation unless
 * the Owner listed it. The API does not call it here. Agents' pods do, and
 * the API's own calls to it (the probe, the sign-in) are held to the whole
 * rule when they are made. A row whose address stays as it is is not
 * judged again: a row stored before the rule can still be renamed, switched
 * off or deleted, and is still handed to the agents that have it.
 */
@Injectable()
export class McpServerService {
  constructor(
    private readonly gateway: IMcpServerGateway,
    private readonly outside: OutsideAddressService,
  ) {}

  async create(
    data: ICreateMcpServerData,
    origin: IToolServerOrigin = {},
  ): Promise<IMcpServerData> {
    await this.assertAddress(data.url, origin);
    return this.gateway.create(data);
  }

  async update(
    existing: IMcpServerData,
    data: IUpdateMcpServerData,
  ): Promise<IMcpServerData> {
    if (data.url !== undefined && data.url !== existing.url) {
      await this.assertAddress(data.url, {});
    }
    return this.gateway.update(existing.id, data);
  }

  /** Throws the 400 of an address the rule refuses. */
  private async assertAddress(
    url: string,
    origin: IToolServerOrigin,
  ): Promise<void> {
    try {
      await this.outside.assertSaveable(url, {
        withoutList: origin.announced === true,
      });
    } catch (e) {
      if (e instanceof OutsideAddressRefused) {
        throw outsideAddressRefusal(e, TOOL_SERVER_REFUSED_PREFIX);
      }
      throw e;
    }
  }
}
