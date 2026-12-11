import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CreateAgentDto, UpdateAgentDto } from '#/agent/agent/dtos';
import { CreateTemplateDto } from '#/agent/template/dtos/createTemplate.dto';
import { UpdateTemplateDto } from '#/agent/template/dtos/updateTemplate.dto';
import {
  AGENT_RESOURCE_FLOOR,
  agentResourceProblems,
  parseCpuToMilli,
  parseMemoryToBytes,
} from './quantity';

/**
 * RANCH-67: an agent's resources are its pod's limits, and every agent pod
 * requests 100m / 512Mi; a limit below the request never starts. The rule
 * refuses it, and every way resources are set goes through the rule.
 */
describe('agent resource floor', () => {
  it('reads Kubernetes quantities', () => {
    expect(parseCpuToMilli('100m')).toBe(100);
    expect(parseCpuToMilli('0.5')).toBe(500);
    expect(parseCpuToMilli('2')).toBe(2000);
    expect(parseCpuToMilli('half')).toBeNull();
    expect(parseMemoryToBytes('512Mi')).toBe(512 * 1024 ** 2);
    expect(parseMemoryToBytes('2Gi')).toBe(2 * 1024 ** 3);
    expect(parseMemoryToBytes('1G')).toBe(1e9);
    expect(parseMemoryToBytes('2GB')).toBeNull();
  });

  it('is the pod request', () => {
    expect(AGENT_RESOURCE_FLOOR).toEqual({ cpu: '100m', memory: '512Mi' });
  });

  it.each([
    [{ cpu: '100m', memory: '512Mi' }],
    [{ cpu: '0.1', memory: '0.5Gi' }],
    [{ cpu: '2000m', memory: '2Gi' }],
  ])('takes %j', (resources) => {
    expect(agentResourceProblems(resources)).toEqual([]);
  });

  it('refuses each field below the floor, by name', () => {
    expect(agentResourceProblems({ cpu: '50m', memory: '2Gi' })).toEqual([
      expect.stringContaining('CPU must be at least 100m'),
    ]);
    expect(agentResourceProblems({ cpu: '1', memory: '256Mi' })).toEqual([
      expect.stringContaining('Memory must be at least 512Mi'),
    ]);
    // 500M is decimal: 500 000 000 bytes, less than 512Mi.
    expect(agentResourceProblems({ cpu: '1', memory: '500M' })).toHaveLength(1);
    expect(
      agentResourceProblems({ cpu: '0.05', memory: '128Mi' }),
    ).toHaveLength(2);
  });

  it('refuses what is not a quantity', () => {
    expect(agentResourceProblems({ cpu: 'lots', memory: '2Gi' })).toEqual([
      expect.stringContaining('CPU must be a Kubernetes quantity'),
    ]);
    expect(agentResourceProblems({ cpu: '1', memory: '' })).toEqual([
      expect.stringContaining('Memory must be a Kubernetes quantity'),
    ]);
    expect(agentResourceProblems({})).toHaveLength(2);
  });

  describe('the routes refuse it', () => {
    const problemsOf = async (cls: new () => object, body: object) =>
      (await validate(plainToInstance(cls, body))).map((e) => e.property);

    it('an agent’s resources, created or updated', async () => {
      const base = { name: 'A', templateId: 't1' };
      expect(
        await problemsOf(CreateAgentDto, {
          ...base,
          resources: { cpu: '50m', memory: '512Mi' },
        }),
      ).toEqual(['resources']);
      expect(
        await problemsOf(UpdateAgentDto, {
          resources: { cpu: '500m', memory: '256Mi' },
        }),
      ).toEqual(['resources']);
      expect(
        await problemsOf(CreateAgentDto, {
          ...base,
          resources: { cpu: '500m', memory: '512Mi' },
        }),
      ).toEqual([]);
      expect(await problemsOf(UpdateAgentDto, { name: 'B' })).toEqual([]);
    });

    it('a template’s defaults, created or updated', async () => {
      const base = { name: 'T', description: 'd', image: 'img' };
      expect(
        await problemsOf(CreateTemplateDto, {
          ...base,
          defaultResources: { cpu: '10m', memory: '2Gi' },
        }),
      ).toEqual(['defaultResources']);
      expect(
        await problemsOf(UpdateTemplateDto, {
          defaultResources: { cpu: '1', memory: '64Mi' },
        }),
      ).toEqual(['defaultResources']);
      expect(
        await problemsOf(UpdateTemplateDto, {
          defaultResources: { cpu: '2000m', memory: '2Gi' },
        }),
      ).toEqual([]);
    });

    it('says why, in the message', async () => {
      const [error] = await validate(
        plainToInstance(UpdateTemplateDto, {
          defaultResources: { cpu: '1', memory: '64Mi' },
        }),
      );
      expect(Object.values(error!.constraints ?? {}).join(' ')).toContain(
        'Memory must be at least 512Mi',
      );
    });
  });
});
