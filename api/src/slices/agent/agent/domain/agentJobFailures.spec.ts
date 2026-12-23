import { AgentJobFailures, IAgentJobFailure } from './agentJobFailures';

describe('AgentJobFailures (RANCH-105)', () => {
  const heardBy = (failures: AgentJobFailures) => {
    const heard: IAgentJobFailure[] = [];
    failures.failures$().subscribe((f) => heard.push(f));
    return heard;
  };

  it('announces a report with the job and the channel named', () => {
    const failures = new AgentJobFailures();
    const heard = heardBy(failures);

    expect(
      failures.accept('a1', { jobName: 'Daily topics', channel: 'telegram' }),
    ).toBe(true);
    expect(heard).toHaveLength(1);
    expect(heard[0]).toMatchObject({
      agentId: 'a1',
      reason:
        'Scheduled job "Daily topics" did not run: its channel telegram is not connected',
    });
  });

  it('refuses what is not a report, and cuts a name that is too long', () => {
    const failures = new AgentJobFailures();
    const heard = heardBy(failures);

    for (const raw of [
      null,
      'x',
      {},
      { jobName: 'x' },
      { jobName: 1, channel: 'c' },
    ]) {
      expect(failures.accept('a1', raw)).toBe(false);
    }
    expect(heard).toEqual([]);

    failures.accept('a1', { jobName: 'n'.repeat(5000), channel: 'telegram' });
    expect(heard[0].reason.length).toBeLessThan(500);
  });
});
