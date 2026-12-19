import 'reflect-metadata';
import { ASSISTANT_GRANT_RESOLVER } from '#/mcp/interfaces/assistant-grant.interface';
import { AssistantAccessModule } from './assistantAccess.module';
import { AssistantAccessWiring } from './assistantAccess.wiring';
import { AssistantToolPolicyService } from './domain/assistantToolPolicy.service';

// The module below reaches the pod gateway through AgentModule.
jest.mock('@kubernetes/client-node', () => ({
  KubeConfig: class {
    loadFromDefault() {}
    loadFromCluster() {}
    makeApiClient() {
      return {};
    }
  },
  CoreV1Api: class {},
  CustomObjectsApi: class {},
  Log: class {},
  Watch: class {},
}));
import { UserRoleTypes } from '#/user/user/domain/user.types';

/**
 * The settings mean nothing until two seams are told about them. This is the
 * spec that fails if the introduction is ever dropped: the tables would
 * still be written, and nobody would be limited by them.
 */
describe('AssistantAccessWiring', () => {
  const build = (assistant: { id: string; name: string } | null) => {
    const access = {
      attachAssistant: jest.fn(),
      onRemoved: jest.fn(),
      reachesBeyond: jest.fn(async () => true),
    };
    const catalog = { addPolicy: jest.fn() };
    const service = {
      assistant: jest.fn(async () => assistant),
      grantFor: jest.fn(async () => ({
        enabled: false,
        names: new Set(),
        level: 'basic',
      })),
      removeUser: jest.fn(async () => undefined),
      attachReach: jest.fn(),
    };
    const policy = { allowedToolsFor: jest.fn() };
    new AssistantAccessWiring(
      access as never,
      catalog as never,
      service as never,
      policy as never,
    ).onModuleInit();
    return { access, catalog, service, policy };
  };

  it('registers the tool policy with the catalogue', () => {
    const { catalog, policy } = build({ id: 'r', name: 'Rancher' });
    expect(catalog.addPolicy).toHaveBeenCalledWith(policy);
  });

  it('hands the access lists the switch of each person', async () => {
    const { access, service } = build({ id: 'r', name: 'Rancher' });
    const provider = access.attachAssistant.mock.calls[0][0];
    expect(await provider.assistantId()).toBe('r');
    expect(
      await provider.forPerson({ userId: 'u1', role: UserRoleTypes.User }),
    ).toEqual({ id: 'r', enabled: false });
    expect(service.grantFor).toHaveBeenCalledWith({
      kind: 'person',
      userId: 'u1',
      role: UserRoleTypes.User,
    });
  });

  it('says there is no switch while there is no assistant', async () => {
    const { access } = build(null);
    const provider = access.attachAssistant.mock.calls[0][0];
    expect(await provider.assistantId()).toBeNull();
    expect(
      await provider.forPerson({ userId: 'u1', role: UserRoleTypes.User }),
    ).toBeNull();
  });

  it('hands the settings the lists’ answer to “does this account reach beyond its editor” (RANCH-79)', async () => {
    const { access, service } = build({ id: 'r', name: 'Rancher' });
    const lists = service.attachReach.mock.calls[0][0];
    const editor = { kind: 'person', userId: 'a1', role: UserRoleTypes.Admin };
    expect(await lists.reachesBeyond(editor, 'u1')).toBe(true);
    expect(access.reachesBeyond).toHaveBeenCalledWith(editor, 'u1');
  });

  it('removes an account’s exception with the account', () => {
    const { access, service } = build({ id: 'r', name: 'Rancher' });
    access.onRemoved.mock.calls[0][0]('u1');
    expect(service.removeUser).toHaveBeenCalledWith('u1');
  });
});

/**
 * The third seam (CLEAN-254) is a token the tool layer looks up: without it
 * an agent ability given to a User is a switch that does nothing, which is
 * the defect that ticket was.
 */
describe('AssistantAccessModule', () => {
  it('answers the tool layer’s grant question with the policy service', () => {
    const providers = Reflect.getMetadata(
      'providers',
      AssistantAccessModule,
    ) as unknown[];
    expect(providers).toContainEqual({
      provide: ASSISTANT_GRANT_RESOLVER,
      useExisting: AssistantToolPolicyService,
    });
    expect(typeof AssistantToolPolicyService.prototype.grantedToolsFor).toBe(
      'function',
    );
  });
});
