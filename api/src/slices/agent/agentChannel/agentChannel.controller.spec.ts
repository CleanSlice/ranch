import 'reflect-metadata';
import { HttpException, NotFoundException } from '@nestjs/common';
import type { Response } from 'express';
import { ROLES_METADATA_KEY } from '#/user/auth/guards/roles.decorator';
import { UserRoleTypes } from '#/user/user/domain';
import type { IAgentGateway } from '#/agent/agent/domain';
import {
  AgentChannelController,
  channelCallerOf,
  channelRefusalToHttp,
} from './agentChannel.controller';
import type { IAgentChannelGateway } from './domain/agentChannel.gateway';
import { ChannelRefusal } from './domain/channelCheck.service';
import type { ChannelConnectService } from './domain/channelConnect.service';
import type { ChannelStateService } from './domain/channelState.service';

/**
 * The routes are thin (RANCH-126): what they add to the services is who is
 * asking, and the status a refusal travels with.
 */
const TOKEN = `123456789:${'A'.repeat(35)}`;

const bearer = (role: UserRoleTypes, sub = 'user-1') =>
  ({ user: { sub, email: '', roles: [role] } }) as never;

const channel = () => ({
  type: 'telegram' as const,
  config: { botToken: TOKEN, botName: 'docs_helper_bot', adminIds: '42' },
});

function harness() {
  const gateway = { getForAgent: jest.fn().mockResolvedValue([channel()]) };
  const connect = {
    save: jest
      .fn()
      .mockResolvedValue({ channels: [channel()], adminIdsLeftOut: false }),
  };
  const state = { read: jest.fn().mockResolvedValue({ channels: [] }) };
  const agent = { id: 'agent-a', status: 'running', lastDeployStartedAt: null };
  const agents = { findById: jest.fn().mockResolvedValue(agent) };
  const res = { setHeader: jest.fn() };
  const controller = new AgentChannelController(
    gateway as unknown as IAgentChannelGateway,
    connect as unknown as ChannelConnectService,
    state as unknown as ChannelStateService,
    agents as unknown as IAgentGateway,
  );
  return {
    controller,
    gateway,
    connect,
    state,
    agents,
    agent,
    res,
    response: res as unknown as Response,
  };
}

describe('who a console request is made for', () => {
  it.each([
    [UserRoleTypes.Owner, true],
    [UserRoleTypes.Admin, true],
    [UserRoleTypes.User, false],
  ])('%s: operator %p, counted by the account', (role, isOperator) => {
    expect(channelCallerOf(bearer(role, 'user-7'))).toEqual({
      accountKey: 'user-7',
      isOperator,
    });
  });

  it('a bearer that is not a person is no operator, whatever roles it carries', () => {
    expect(
      channelCallerOf(bearer(UserRoleTypes.Owner, 'agent:agent-a')).isOperator,
    ).toBe(false);
    expect(channelCallerOf({} as never)).toEqual({
      accountKey: 'unknown',
      isOperator: false,
    });
  });
});

describe('a refused save as its HTTP answer', () => {
  it.each([
    ['CHANNEL_TOKEN_SHAPE', 400],
    ['CHANNEL_TOKEN_REFUSED', 400],
    ['CHANNEL_BOT_IN_USE', 409],
    ['CHANNEL_CHECK_UNREACHABLE', 424],
  ] as const)('%s answers %i with { code, message }', (code, status) => {
    const { res, response } = harness();
    const answer = channelRefusalToHttp(
      new ChannelRefusal(code, 'A sentence.'),
      response,
    ) as HttpException;

    expect(answer).toBeInstanceOf(HttpException);
    expect(answer.getStatus()).toBe(status);
    expect(answer.getResponse()).toEqual({ code, message: 'A sentence.' });
    // Below 500, so the error rules report none of them.
    expect(status).toBeLessThan(500);
    expect(res.setHeader).not.toHaveBeenCalled();
  });

  it('RATE_LIMITED answers 429 with the wait, in the body and in Retry-After', () => {
    const { res, response } = harness();
    const answer = channelRefusalToHttp(
      new ChannelRefusal('RATE_LIMITED', 'Later.', 40),
      response,
    ) as HttpException;

    expect(answer.getStatus()).toBe(429);
    expect(answer.getResponse()).toEqual({
      code: 'RATE_LIMITED',
      message: 'Later.',
      retryAfterSec: 40,
    });
    expect(res.setHeader).toHaveBeenCalledWith('Retry-After', '40');
  });

  it('hands anything else back as it came', () => {
    const { response } = harness();
    const failure = new Error('s3 is down');

    expect(channelRefusalToHttp(failure, response)).toBe(failure);
  });
});

describe('AgentChannelController', () => {
  it('the save goes through the connect service, for the person asking, and answers without the token', async () => {
    const { controller, connect, response } = harness();
    const channels = [{ type: 'telegram' as const, config: { adminIds: '7' } }];

    const answer = await controller.setChannels(
      'agent-a',
      { channels },
      bearer(UserRoleTypes.Admin, 'user-admin'),
      response,
    );

    expect(connect.save).toHaveBeenCalledWith('agent-a', channels, {
      accountKey: 'user-admin',
      isOperator: true,
    });
    expect(answer).toEqual([
      {
        type: 'telegram',
        config: {
          botTokenSet: true,
          botName: 'docs_helper_bot',
          adminIds: '42',
        },
      },
    ]);
    expect(JSON.stringify(answer)).not.toContain(TOKEN);
  });

  it('a refused save is thrown with its status, and the token is in no part of it', async () => {
    const { controller, connect, response } = harness();
    connect.save.mockRejectedValue(
      new ChannelRefusal('CHANNEL_TOKEN_REFUSED', 'Telegram does not accept.'),
    );

    const thrown = await controller
      .setChannels(
        'agent-a',
        { channels: [{ type: 'telegram', config: { botToken: TOKEN } }] },
        bearer(UserRoleTypes.Owner),
        response,
      )
      .catch((e: unknown) => e as HttpException);

    expect(thrown).toBeInstanceOf(HttpException);
    expect((thrown as HttpException).getStatus()).toBe(400);
    expect(JSON.stringify((thrown as HttpException).getResponse())).toBe(
      '{"code":"CHANNEL_TOKEN_REFUSED","message":"Telegram does not accept."}',
    );
  });

  it('the list holds no admin chat ids for a caller who is not an operator', async () => {
    const { controller } = harness();

    const forOperator = await controller.getChannels(
      'agent-a',
      bearer(UserRoleTypes.Admin),
    );
    const forCreator = await controller.getChannels(
      'agent-a',
      bearer(UserRoleTypes.User),
    );

    expect(forOperator[0].config.adminIds).toBe('42');
    expect(forCreator[0].config).toEqual({
      botTokenSet: true,
      botName: 'docs_helper_bot',
    });
  });

  it('the state read is made for the person asking, about the agent as it is now', async () => {
    const { controller, state, agent } = harness();

    await controller.getChannelState('agent-a', bearer(UserRoleTypes.Owner));

    expect(state.read).toHaveBeenCalledWith(agent, {
      accountKey: 'user-1',
      isOperator: true,
    });
  });

  it('the state of an agent that is not there is not found, and nobody is asked', async () => {
    const { controller, agents, state } = harness();
    agents.findById.mockResolvedValue(null);

    await expect(
      controller.getChannelState('agent-x', bearer(UserRoleTypes.Owner)),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(state.read).not.toHaveBeenCalled();
  });

  it.each(['getChannels', 'setChannels', 'getChannelState'] as const)(
    '%s is an Owner’s and an Admin’s, stated on the route',
    (method) => {
      const handler = Object.getOwnPropertyDescriptor(
        AgentChannelController.prototype,
        method,
      )?.value as object;
      expect(Reflect.getMetadata(ROLES_METADATA_KEY, handler)).toEqual([
        UserRoleTypes.Owner,
        UserRoleTypes.Admin,
      ]);
    },
  );
});
