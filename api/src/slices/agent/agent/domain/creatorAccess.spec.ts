import { NotFoundException } from '@nestjs/common';
import { AgentDeployService } from './agentDeploy.service';
import { ANSWER_RULE_PATH } from './answerRule';
import { RUNTIME_ACCESS_PATH, storeWithCreatorActive } from './creatorAccess';

/**
 * RANCH-68: a User who created an agent writes to it without the runtime's
 * "send this code to the bot owner". Ranch marks the creator active in the
 * runtime's access store before each deploy, as an operator approving the
 * code would, and changes nothing else.
 */
const NOW = 1_765_000_000_000;
const parse = (s: string | null) => JSON.parse(s ?? 'null');

describe('storeWithCreatorActive', () => {
  it('starts a store for an agent that has none', () => {
    expect(parse(storeWithCreatorActive(null, 'u-1', NOW))).toEqual({
      users: {
        'u-1': {
          userId: 'u-1',
          status: 'active',
          createdAt: NOW,
          activatedAt: NOW,
        },
      },
    });
  });

  it('lets in a creator who was asked for a code, and drops the code', () => {
    const current = JSON.stringify({
      users: {
        'u-1': {
          userId: 'u-1',
          status: 'pending',
          accessCode: '2C1AE2',
          createdAt: 5,
        },
        'u-2': {
          userId: 'u-2',
          status: 'pending',
          accessCode: 'AAAAAA',
          createdAt: 6,
        },
      },
      strategyOverride: { name: 'approval' },
    });
    const next = parse(storeWithCreatorActive(current, 'u-1', NOW));
    expect(next.users['u-1']).toEqual({
      userId: 'u-1',
      status: 'active',
      createdAt: 5,
      activatedAt: NOW,
    });
    // Everybody else, and the strategy, as they were.
    expect(next.users['u-2']).toEqual({
      userId: 'u-2',
      status: 'pending',
      accessCode: 'AAAAAA',
      createdAt: 6,
    });
    expect(next.strategyOverride).toEqual({ name: 'approval' });
  });

  it.each(['active', 'admin', 'blocked'])(
    'writes nothing for a creator who is %s there',
    (status) => {
      const current = JSON.stringify({
        users: { 'u-1': { userId: 'u-1', status, createdAt: 1 } },
      });
      expect(storeWithCreatorActive(current, 'u-1', NOW)).toBeNull();
    },
  );

  it.each(['{not json', '[]', '{"users": []}', '"text"'])(
    'leaves a store it cannot read alone: %s',
    (current) => {
      expect(storeWithCreatorActive(current, 'u-1', NOW)).toBeNull();
    },
  );
});

describe('AgentDeployService admits the creator before the pod starts', () => {
  function bed(agent: Record<string, unknown>, stored: string | null) {
    const order: string[] = [];
    const fileGateway = {
      read: jest.fn(() =>
        stored === null
          ? Promise.reject(new NotFoundException('File not found'))
          : Promise.resolve({ content: stored }),
      ),
      saveRaw: jest.fn(() => {
        order.push('saveRaw');
        return Promise.resolve();
      }),
      resyncFromTemplate: jest.fn(),
      syncSkills: jest.fn(),
    };
    const workflowService = {
      submitAgentWorkflow: jest.fn(() => {
        order.push('submit');
        return Promise.resolve('wf-1');
      }),
      checkBridleSettings: jest.fn().mockResolvedValue(null),
      cancelAgentWorkflow: jest.fn(),
    };
    const agentGateway = {
      findById: jest.fn().mockResolvedValue({
        id: 'a1',
        templateId: 't1',
        status: 'stopped',
        workflowId: null,
        firstDeployedAt: new Date(),
        isAdmin: false,
        createdById: null,
        ...agent,
      }),
      updateStatus: jest.fn(),
      markDeployStarted: jest.fn(),
      setWorkflowId: jest.fn(),
      setFirstDeployedAt: jest.fn(),
      setStatusReason: jest.fn(),
    };
    const service = new AgentDeployService(
      agentGateway as never,
      {
        findById: jest
          .fn()
          .mockResolvedValue({ id: 't1', image: 'img', skillIds: [] }),
      } as never,
      workflowService as never,
      { issueAgentServiceToken: jest.fn().mockResolvedValue('tok') } as never,
      fileGateway as never,
      { findByIds: jest.fn().mockResolvedValue([]) } as never,
      { delete: jest.fn() } as never,
      { mark: jest.fn(), clear: jest.fn(), isStale: jest.fn() } as never,
    );
    return { service, fileGateway, workflowService, order };
  }

  it('writes the creator into the store, before the workflow is submitted', async () => {
    const b = bed({ createdById: 'u-1' }, null);
    await b.service.deploy('a1');
    expect(b.fileGateway.saveRaw).toHaveBeenCalledWith(
      'a1',
      RUNTIME_ACCESS_PATH,
      expect.stringContaining('"status": "active"'),
    );
    expect(b.order).toEqual(['saveRaw', 'submit']);
  });

  it('writes nothing for an agent with no creator, or the assistant', async () => {
    for (const agent of [
      { createdById: null },
      { createdById: 'u-1', isAdmin: true },
    ]) {
      const b = bed(agent, null);
      await b.service.deploy('a1');
      // The one read of every start: the look for a rule that waits
      // (RANCH-126). The store itself is not read.
      expect(b.fileGateway.read.mock.calls).toEqual([['a1', ANSWER_RULE_PATH]]);
      expect(b.fileGateway.saveRaw).not.toHaveBeenCalled();
      expect(b.workflowService.submitAgentWorkflow).toHaveBeenCalledTimes(1);
    }
  });

  it('writes nothing when the creator is already in', async () => {
    const b = bed(
      { createdById: 'u-1' },
      JSON.stringify({ users: { 'u-1': { userId: 'u-1', status: 'active' } } }),
    );
    await b.service.deploy('a1');
    expect(b.fileGateway.saveRaw).not.toHaveBeenCalled();
  });

  it('still deploys when the store cannot be reached', async () => {
    const b = bed({ createdById: 'u-1' }, null);
    b.fileGateway.read.mockImplementation(() =>
      Promise.reject(new Error('S3 bucket is not configured')),
    );
    await b.service.deploy('a1');
    expect(b.fileGateway.saveRaw).not.toHaveBeenCalled();
    expect(b.workflowService.submitAgentWorkflow).toHaveBeenCalledTimes(1);
  });
});
