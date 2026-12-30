import 'reflect-metadata';
import { HttpException, NotFoundException } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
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
import type { AnswerRuleService } from './domain/answerRule.service';
import { ChannelRefusal } from './domain/channelCheck.service';
import type { ChannelConnectService } from './domain/channelConnect.service';
import type { ChannelStateService } from './domain/channelState.service';
import { SetAgentAnswerRuleDto } from './dtos';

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

// What the rule service answers after a choice: the rule now, and what waits.
const WAITING = {
  rule: 'let_in',
  chosen: 'everyone',
  alsoDecides: { shareLink: false, embed: false },
};

function harness() {
  const gateway = { getForAgent: jest.fn().mockResolvedValue([channel()]) };
  const connect = {
    save: jest
      .fn()
      .mockResolvedValue({ channels: [channel()], adminIdsLeftOut: false }),
  };
  const state = { read: jest.fn().mockResolvedValue({ channels: [] }) };
  const answerRule = { choose: jest.fn().mockResolvedValue(WAITING) };
  const agent = { id: 'agent-a', status: 'running', lastDeployStartedAt: null };
  const agents = { findById: jest.fn().mockResolvedValue(agent) };
  const res = { setHeader: jest.fn() };
  const controller = new AgentChannelController(
    gateway as unknown as IAgentChannelGateway,
    connect as unknown as ChannelConnectService,
    state as unknown as ChannelStateService,
    answerRule as unknown as AnswerRuleService,
    agents as unknown as IAgentGateway,
  );
  return {
    controller,
    gateway,
    connect,
    state,
    answerRule,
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

  it('a choice of who the agent answers goes through the rule service, about the agent as it is now', async () => {
    const { controller, answerRule, agent } = harness();

    const answer = await controller.setAnswerRule('agent-a', {
      rule: 'everyone',
    });

    expect(answerRule.choose.mock.calls).toEqual([[agent, 'everyone']]);
    expect(answer).toEqual(WAITING);
  });

  it('a choice for an agent that is not there is not found, and nothing is recorded', async () => {
    const { controller, agents, answerRule } = harness();
    agents.findById.mockResolvedValue(null);

    await expect(
      controller.setAnswerRule('agent-x', { rule: 'everyone' }),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(answerRule.choose).not.toHaveBeenCalled();
  });

  it('only everyone and let_in can be chosen: the body refuses anything else', async () => {
    const refused = async (rule: unknown) =>
      (await validate(plainToInstance(SetAgentAnswerRuleDto, { rule }))).length;

    expect(await refused('everyone')).toBe(0);
    expect(await refused('let_in')).toBe(0);
    for (const rule of ['other', 'public', '', undefined, 7]) {
      expect(await refused(rule)).toBeGreaterThan(0);
    }
  });

  const rolesOf = (
    method: 'getChannels' | 'setChannels' | 'getChannelState' | 'setAnswerRule',
  ) =>
    Reflect.getMetadata(
      ROLES_METADATA_KEY,
      Object.getOwnPropertyDescriptor(AgentChannelController.prototype, method)
        ?.value as object,
    ) as UserRoleTypes[];

  // RANCH-126, pull request 4: the role lets a User as far as the guard, and
  // `@ManagesAgent` on the class lets in only the agent's creator
  // (agentManage.guard.spec.ts pins that for these routes).
  it.each(['getChannels', 'setChannels', 'getChannelState'] as const)(
    '%s is open to the role User too, stated on the route',
    (method) => {
      expect(rolesOf(method)).toEqual([
        UserRoleTypes.Owner,
        UserRoleTypes.Admin,
        UserRoleTypes.User,
      ]);
    },
  );

  // The role guard refuses anybody below Admin: an agent's creator reads
  // the rule in the state read and does not change it.
  it('the rule of who the agent answers stays an Owner’s and an Admin’s', () => {
    expect(rolesOf('setAnswerRule')).toEqual([
      UserRoleTypes.Owner,
      UserRoleTypes.Admin,
    ]);
  });

  describe('for the agent’s creator, a User', () => {
    const creator = () => bearer(UserRoleTypes.User, 'user-creator');
    const NOT_AN_OPERATOR = { accountKey: 'user-creator', isOperator: false };

    it('a save is made as a caller who is not an operator, and answers no admin chat ids', async () => {
      const { controller, connect, response } = harness();
      const channels = [
        {
          type: 'telegram' as const,
          config: { botToken: TOKEN, adminIds: '666' },
        },
      ];

      const answer = await controller.setChannels(
        'agent-a',
        { channels },
        creator(),
        response,
      );

      // The service drops the ids of such a caller (channelConnect.service.spec.ts).
      expect(connect.save).toHaveBeenCalledWith(
        'agent-a',
        channels,
        NOT_AN_OPERATOR,
      );
      expect(answer).toEqual([
        {
          type: 'telegram',
          config: { botTokenSet: true, botName: 'docs_helper_bot' },
        },
      ]);
    });

    it('the state read is made as a caller who is not an operator', async () => {
      const { controller, state, agent } = harness();

      await controller.getChannelState('agent-a', creator());

      // The service answers such a caller no ids (channelState.service.spec.ts).
      expect(state.read).toHaveBeenCalledWith(agent, NOT_AN_OPERATOR);
    });
  });
});
