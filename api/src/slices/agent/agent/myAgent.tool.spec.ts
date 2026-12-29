import { ForbiddenException } from '@nestjs/common';
import type { Request } from 'express';
import { asGuest, asPerson } from '#/mcp/testing';
import type { ToolResult } from '#/mcp/tooling';
import { UserRoleTypes } from '#/user/user/domain';
import type { UserAgentService } from './domain/userAgent.service';
import { UserAgentError, UserAgentErrorCodes } from './domain/userAgent.types';
import { MyAgentTool } from './myAgent.tool';

/**
 * A person's own agents from the chat (RANCH-132). What matters: the person
 * is the party the call is made for, the service that holds the quota and
 * the offered templates is the one asked, a refusal says nothing was
 * created, and the new agent comes back as four fields, not as its row.
 */
const assistant = (): Request =>
  ({
    user: { sub: 'agent:agent-ops', email: '', roles: [UserRoleTypes.Owner] },
  }) as unknown as Request;

const asUser = () => asPerson(assistant(), UserRoleTypes.User, 'user-1');

const OFFER = {
  canCreate: true,
  reason: null,
  quota: { quota: 2, owned: 1 },
  templates: [{ id: 'template-1', name: 'Docs Helper' }],
};

function harness() {
  const offer = jest.fn(() => Promise.resolve(OFFER));
  const create = jest.fn(
    (_who: unknown, input: { templateId: string; name: string }) =>
      Promise.resolve({
        id: 'agent-new',
        name: input.name,
        templateId: input.templateId,
        status: 'deploying',
        // What the row also holds: none of it is the tool's to hand back.
        llmCredentialId: 'SENTINEL-CREDENTIAL',
        config: { secret: 'SENTINEL-CONFIG' },
      }),
  );
  const tool = new MyAgentTool({
    offer,
    create,
  } as unknown as UserAgentService);
  return { tool, offer, create };
}

const textOf = (result: ToolResult) =>
  (result.content[0] as { text: string }).text;

describe('a person’s own agents (RANCH-132)', () => {
  it('the offer is asked for the person the call is made for', async () => {
    const { tool, offer } = harness();
    const result = await tool.getMyAgentOffer({}, null, asUser());
    expect(offer).toHaveBeenCalledWith({
      userId: 'user-1',
      role: UserRoleTypes.User,
    });
    expect(JSON.parse(textOf(result))).toEqual(OFFER);
  });

  it('creates from a template and a name, as that person, and answers four fields', async () => {
    const { tool, create } = harness();
    const result = await tool.createMyAgent(
      { templateId: 'template-1', name: 'Bakery' },
      null,
      asUser(),
    );
    expect(create).toHaveBeenCalledWith(
      { userId: 'user-1', role: UserRoleTypes.User },
      { templateId: 'template-1', name: 'Bakery' },
    );
    expect((JSON.parse(textOf(result)) as { agent: unknown }).agent).toEqual({
      id: 'agent-new',
      name: 'Bakery',
      templateId: 'template-1',
      status: 'deploying',
    });
    expect(textOf(result)).not.toContain('SENTINEL');
  });

  it('a template that is not offered is not found, and nothing is created', async () => {
    const { tool, create } = harness();
    create.mockRejectedValueOnce(
      new UserAgentError(UserAgentErrorCodes.TemplateNotFound, 'no'),
    );
    const result = await tool.createMyAgent(
      { templateId: 'template-9', name: 'Bakery' },
      null,
      asUser(),
    );
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain('Template template-9 not found');
    expect(textOf(result)).toContain('Nothing was created.');
  });

  it('a reached quota is said with its code', async () => {
    const { tool, create } = harness();
    create.mockRejectedValueOnce(
      new UserAgentError(
        UserAgentErrorCodes.QuotaReached,
        'You have 2 of 2 agents.',
      ),
    );
    const result = await tool.createMyAgent(
      { templateId: 'template-1', name: 'Bakery' },
      null,
      asUser(),
    );
    expect(result.isError).toBe(true);
    expect(textOf(result)).toBe(
      'You have 2 of 2 agents. (QUOTA_REACHED) Nothing was created.',
    );
  });

  it('an ordinary agent is not offered these tools and is refused, whoever it answers', async () => {
    const { tool, offer, create } = harness();
    // Answering the Owner: their role has no quota and sees every template.
    const through = asPerson(
      { user: { sub: 'agent:a2', email: '', roles: [] } } as unknown as Request,
      UserRoleTypes.Owner,
      'owner-1',
    );
    expect(await tool.isListedForRequest(through)).toBe(false);
    expect(await tool.isListedForRequest(asUser())).toBe(true);
    const offered = await tool.getMyAgentOffer({}, null, through);
    const created = await tool.createMyAgent(
      { templateId: 'template-1', name: 'Bakery' },
      null,
      through,
    );
    expect(offered.isError).toBe(true);
    expect(created.isError).toBe(true);
    expect(textOf(created)).toContain('Nothing was done.');
    expect(offer).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
  });

  it('a guest has no agents of their own: both tools refuse before the service', async () => {
    const { tool, offer, create } = harness();
    const guest = asGuest(assistant());
    await expect(tool.getMyAgentOffer({}, null, guest)).rejects.toThrow(
      ForbiddenException,
    );
    await expect(
      tool.createMyAgent({ templateId: 'template-1', name: 'x' }, null, guest),
    ).rejects.toThrow(ForbiddenException);
    expect(offer).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
  });
});
