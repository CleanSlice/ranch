import { readFileSync } from 'fs';
import * as path from 'path';
import { Agent } from '@prisma/client';
import { AgentMapper } from '#/agent/agent/data/agent.mapper';
import { PUBLIC_METADATA_KEY } from '#/user/auth/guards/public.decorator';
import { ShareLimitsDto } from '#/agent/shareLink/dtos';
import { BridleController } from '#/bridle/bridle.controller';
import {
  BridleAgentHealthDto,
  BridleConnectedAgentDto,
  BridleHealthDto,
} from '#/bridle/dtos';
import { AgentLimitController } from './agentLimit.controller';

/**
 * Limit values, usage figures and "this agent is at its limit" are for the
 * people who may edit the agent (FR-051). The agent record is not such a
 * place: it is what `GET /agents/public` returns and what the status stream
 * sends to anyone who subscribes, signed in or not (CLEAN-225). So limits
 * live in their own table and travel on their own routes, and this file is
 * what notices if someone later "just adds the field to the agent".
 *
 * One exception, on purpose (CLEAN-237): `POST /share/resolve` tells a share
 * visitor the configured values, so the page can say what the limits are.
 * Values only. How much is used, whether the agent is at its limit and how
 * long the wait is stay where they were.
 */
const LIMIT_WORDS = [
  'perMinute',
  'perHour',
  'perDay',
  'atLimit',
  'needsLimits',
  'retryAfter',
  'AgentLimit',
  'AgentLoad',
];

const source = (relative: string) =>
  readFileSync(path.join(__dirname, '..', relative), 'utf8');

describe('request limits stay off every anonymous surface', () => {
  it('keeps them off the agent record that the public list and the status stream carry', () => {
    const record = new AgentMapper().toEntity({
      id: 'a',
      config: {},
      resources: {},
    } as unknown as Agent);

    for (const key of Object.keys(record)) {
      expect(key.toLowerCase()).not.toContain('limit');
      expect(key.toLowerCase()).not.toContain('load');
    }
  });

  it.each([
    // What an agent looks like on the wire.
    'agent/dtos/agent.dto.ts',
    'agent/domain/agent.types.ts',
    'agent/data/agent.mapper.ts',
    // What the status stream sends.
    'agent/domain/agentStatus.service.ts',
    'agent/dtos/agentStatus.dto.ts',
  ])('%s names nothing about limits', (file) => {
    const text = source(file);
    for (const word of LIMIT_WORDS) {
      expect(text).not.toContain(word);
    }
  });

  it('has no public route in the limits controller', () => {
    expect(
      Reflect.getMetadata(PUBLIC_METADATA_KEY, AgentLimitController),
    ).toBeUndefined();
    for (const name of Object.getOwnPropertyNames(
      AgentLimitController.prototype,
    )) {
      const handler = (
        AgentLimitController.prototype as unknown as Record<string, unknown>
      )[name];
      if (typeof handler !== 'function') continue;
      expect(Reflect.getMetadata(PUBLIC_METADATA_KEY, handler)).toBeUndefined();
    }
  });

  it('lets a share visitor read the configured values and nothing else', () => {
    // The three values are the whole DTO: a usage figure added to it later
    // fails here by name.
    const fields = (
      Reflect.getMetadata(
        'swagger/apiModelPropertiesArray',
        ShareLimitsDto.prototype,
      ) as string[]
    ).map((field) => field.replace(/^:/, ''));
    expect(fields.sort()).toEqual(['perDay', 'perHour', 'perMinute']);

    const text = source('shareLink/dtos/shareResolve.dto.ts');
    for (const word of [
      'atLimit',
      'needsLimits',
      'retryAfter',
      'AgentLoad',
      'inFlight',
    ]) {
      expect(text).not.toContain(word);
    }
  });
});

/**
 * The same kind of figure, on the hub's status routes (RANCH-79): how many
 * browsers are connected to an agent is how many people are talking to it
 * right now. The three routes are public, for a widget that asks whether the
 * agent is there, and they used to say the number to anyone:
 *
 *   GET api/agent/health            the whole installation
 *   GET api/agent/:agentId/health   one agent
 *   GET api/agent/list              every connected agent
 *
 * It is for a console session of a person who manages the agent. This file
 * is what notices if a count is put back on an answer anybody can ask for.
 */
describe('connection counts stay off every anonymous surface', () => {
  const COUNT_FIELDS = ['browserClients', 'clients'];

  const fieldsOf = (dto: { prototype: object }) =>
    (
      Reflect.getMetadata(
        'swagger/apiModelPropertiesArray',
        dto.prototype,
      ) as string[]
    ).map((field) => field.replace(/^:/, ''));

  const isRequired = (dto: { prototype: object }, field: string) =>
    (
      Reflect.getMetadata(
        'swagger/apiModelProperties',
        dto.prototype,
        field,
      ) as { required?: boolean }
    ).required !== false;

  function statusRoutes(session: 'none' | 'not-a-manager') {
    const hub = {
      health: () => ({ ok: true, agentConnected: true }),
      agentHealth: (agentId: string) => ({
        ok: true,
        agentConnected: true,
        browserClients: 4,
        agentId,
      }),
      listAgents: () => [{ agentId: 'agent-a', clients: 4 }],
    };
    const jwt = {
      verify: () => ({ sub: 'user-1', sid: 'session-1', roles: ['Admin'] }),
    };
    const reach = {
      admits: () => Promise.resolve(true),
      admitsFrom: () => Promise.resolve(true),
      // The session in this file is an open one.
      ended: () => Promise.resolve(false),
      // The real answer for no session, and for a person who does not
      // manage the agent.
      manages: () => Promise.resolve(false),
      reached: (_session: unknown, items: unknown[]) => Promise.resolve(items),
    };
    const rest = Array.from({ length: 10 }, () => ({}));
    const controller = new (BridleController as unknown as new (
      ...args: unknown[]
    ) => BridleController)(hub, jwt, ...rest, reach);
    const req = {
      headers: session === 'none' ? {} : { authorization: 'Bearer token' },
    };
    return { controller, req };
  }

  it('the three routes are the ones named above', () => {
    const handlers = BridleController.prototype as unknown as Record<
      string,
      object
    >;
    const path = (handler: string) =>
      Reflect.getMetadata('path', handlers[handler]) as string;
    expect(Reflect.getMetadata('path', BridleController)).toBe('api/agent');
    expect(path('health')).toBe('health');
    expect(path('agentHealth')).toBe(':agentId/health');
    expect(path('listAgents')).toBe('list');
  });

  it('the installation-wide answer has no count to give', () => {
    for (const field of COUNT_FIELDS) {
      expect(fieldsOf(BridleHealthDto)).not.toContain(field);
    }
  });

  it('a count is never a required part of an answer about an agent', () => {
    expect(isRequired(BridleAgentHealthDto, 'browserClients')).toBe(false);
    expect(isRequired(BridleConnectedAgentDto, 'clients')).toBe(false);
  });

  it.each(['none', 'not-a-manager'] as const)(
    'the three routes answer without one (session: %s)',
    async (session) => {
      const { controller, req } = statusRoutes(session);
      const answers = [
        await controller.health(),
        await controller.agentHealth('agent-a', req),
        ...(await controller.listAgents(req)),
      ];
      expect(answers).toHaveLength(3);
      for (const answer of answers) {
        for (const field of COUNT_FIELDS) {
          expect(answer).not.toHaveProperty(field);
        }
      }
    },
  );
});
