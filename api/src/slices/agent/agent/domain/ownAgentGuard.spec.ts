import { AgentDeployService } from './agentDeploy.service';
import {
  OWN_AGENT_GUARD_SKILL,
  OWN_AGENT_GUARD_SKILL_NAME,
} from './ownAgentGuard';

/**
 * RANCH-71: an agent a User created carries its limits as a skill, always in
 * its prompt, written with the template's skills on every create and start.
 * An operator's agent does not.
 */
describe('the limits of a User’s own agent', () => {
  function bed(role: string | null) {
    const fileGateway = { syncSkills: jest.fn().mockResolvedValue(1) };
    const users = {
      findById: jest.fn().mockResolvedValue(role ? { id: 'u-1', role } : null),
    };
    const service = new AgentDeployService(
      {} as never,
      {
        findById: jest.fn().mockResolvedValue({ id: 't1', skillIds: ['s1'] }),
      } as never,
      {} as never,
      {} as never,
      fileGateway as never,
      {
        findByIds: jest
          .fn()
          .mockResolvedValue([
            { name: 'cooking', body: '# Cooking', files: [] },
          ]),
      } as never,
      {} as never,
      {} as never,
      users as never,
    );
    const names = () =>
      (fileGateway.syncSkills.mock.calls[0]![1] as { name: string }[]).map(
        (b) => b.name,
      );
    return { service, names, users };
  }

  it('is written with the template’s skills when the creator is a User', async () => {
    const b = bed('User');
    await b.service.syncSkillsFromTemplate('a1', 't1', 'u-1');
    expect(b.names()).toEqual(['cooking', OWN_AGENT_GUARD_SKILL_NAME]);
  });

  it.each(['Owner', 'Admin', null])(
    'is not, for a creator who is %s',
    async (role) => {
      const b = bed(role);
      await b.service.syncSkillsFromTemplate('a1', 't1', 'u-1');
      expect(b.names()).toEqual(['cooking']);
    },
  );

  it('is not, for an agent with no creator, and nobody is looked up', async () => {
    const b = bed('User');
    await b.service.syncSkillsFromTemplate('a1', 't1', null);
    expect(b.names()).toEqual(['cooking']);
    expect(b.users.findById).not.toHaveBeenCalled();
  });

  it('is always in the prompt, for every sender', () => {
    expect(OWN_AGENT_GUARD_SKILL.body).toMatch(
      /^---\nname: ranch-own-agent-limits\n/,
    );
    expect(OWN_AGENT_GUARD_SKILL.body).toContain('metadata:\n  always: true');
    // An admin-only skill would be out of the very turns it is for.
    expect(OWN_AGENT_GUARD_SKILL.body).not.toContain('audience');
    expect(OWN_AGENT_GUARD_SKILL.body).not.toContain('admin-only');
  });
});
