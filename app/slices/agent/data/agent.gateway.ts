import { AgentLimitsService, AgentsService, FilesService, PeersService } from '#api';
import { BaseGateway } from '#common/data/BaseGateway';
import { unwrapEnvelope } from '#common/data/unwrapEnvelope';
import { IAgentGateway } from '../domain/agent.gateway';
import {
  CreateMineRefused,
  type IAgentCreateInput,
  type IAgentCreateMineInput,
  type IAgentData,
  type IAgentLinkData,
  type IAgentOffer,
  type IAgentToolState,
  type IAgentUpdateInput,
  IDENTITY_FILE_NAMES,
  type IIdentityFile,
  type IdentityFileName,
} from '../domain/agent.types';
import { AgentMapper } from './agent.mapper';

interface IHeyApiResult {
  data?: unknown;
  error?: unknown;
  response?: { status?: number };
}

/**
 * The generated client never throws: a 4xx/5xx comes back as `res.error` (the
 * server's body) and a network failure as an empty `{}`. The mutations the
 * sheet drives optimistically need a thrown error, or the store never rolls
 * the status back and the sheet has nothing to show — an aborted stop left
 * the node reading "stopped" while the agent kept running. The server's
 * message travels as received; a network failure carries none, so the sheet
 * shows only its own title. `response.status` stays on the error for the 401
 * check in useAgentControls.
 */
function unwrapOrThrow<T>(res: IHeyApiResult): T | null {
  if (res.error !== undefined && res.error !== null) {
    const message = (res.error as { message?: unknown }).message;
    const err = new Error(typeof message === 'string' ? message : '') as Error & {
      response?: { status?: number };
    };
    err.response = { status: res.response?.status };
    throw err;
  }
  return unwrapEnvelope<T>(res.data);
}

export class AgentGateway extends BaseGateway implements IAgentGateway {
  private mapper = new AgentMapper();

  findAll(): Promise<IAgentData[]> {
    return this.execute(async () => {
      const res = await AgentsService.agentControllerFindAll();
      // A refused or unreachable list is not an empty one. Answering `[]`
      // here made the store replace its collection with nothing on every
      // failed poll: thirty seconds after a session ended, the page kept
      // behind the session-ended dialog lost its agent (CLEAN-231). Thrown,
      // the store keeps the rows it has, as its `fetchAll` says it does.
      return this.mapper.toList(unwrapOrThrow(res as IHeyApiResult));
    });
  }

  findPublic(): Promise<IAgentData[]> {
    return this.execute(async () => {
      const res = await AgentsService.agentControllerFindPublic();
      return this.mapper.toList(unwrapEnvelope(res.data));
    });
  }

  findById(id: string): Promise<IAgentData | null> {
    return this.execute(async () => {
      // `throwOnError` is the point (CLEAN-260): the generated client
      // otherwise hands a refusal back as an ordinary result with no data,
      // and a request that failed read exactly like an agent that is not
      // there. The store tells them apart by the status.
      const res = await AgentsService.agentControllerFindById({
        path: { id },
        throwOnError: true,
      });
      return this.mapper.toEntity(unwrapEnvelope(res.data));
    });
  }

  create(input: IAgentCreateInput): Promise<IAgentData | null> {
    return this.execute(async () => {
      const res = await AgentsService.agentControllerCreate({
        body: this.mapper.toCreateDto(input),
      });
      return this.mapper.toEntity(unwrapEnvelope(res.data));
    });
  }

  update(id: string, input: IAgentUpdateInput): Promise<IAgentData | null> {
    return this.execute(async () => {
      const res = await AgentsService.agentControllerUpdate({
        path: { id },
        body: this.mapper.toUpdateDto(input),
      });
      return this.mapper.toEntity(unwrapEnvelope(res.data));
    });
  }

  // The caller's own pin (CLEAN-231): its own two routes, both answering 204
  // with no body. A refusal is thrown, as for the lifecycle actions, so the
  // store rolls the optimistic flip back.
  setPinned(id: string, pinned: boolean): Promise<void> {
    return this.execute(async () => {
      const res = pinned
        ? await AgentsService.pinAgent({ path: { id } })
        : await AgentsService.unpinAgent({ path: { id } });
      unwrapOrThrow(res);
    });
  }

  remove(id: string): Promise<void> {
    return this.execute(async () => {
      // `wipeS3` is required by the SDK type; default to non-destructive so a
      // plain delete never wipes the agent's S3 data.
      // The client never throws (RANCH-69): a refusal is in `res.error`.
      const res = await AgentsService.agentControllerRemove({
        path: { id },
        query: { wipeS3: 'false' },
      });
      unwrapOrThrow(res);
    });
  }

  restart(id: string): Promise<IAgentData | null> {
    return this.execute(async () => {
      const res = await AgentsService.agentControllerRestart({ path: { id } });
      return this.mapper.toEntity(unwrapOrThrow(res));
    });
  }

  stop(id: string): Promise<IAgentData | null> {
    return this.execute(async () => {
      const res = await AgentsService.agentControllerStop({ path: { id } });
      return this.mapper.toEntity(unwrapOrThrow(res));
    });
  }

  start(id: string): Promise<IAgentData | null> {
    return this.execute(async () => {
      const res = await AgentsService.agentControllerStart({ path: { id } });
      return this.mapper.toEntity(unwrapOrThrow(res));
    });
  }

  getLinks(): Promise<IAgentLinkData[]> {
    return this.execute(async () => {
      const res = await PeersService.listAgentLinks();
      return this.mapper.toLinks(unwrapEnvelope(res.data));
    });
  }

  // The generated client never throws: a refusal or a network failure leaves
  // `data` empty, which reads as "no answer" — never as "limits off".
  getLimitsEnabled(id: string): Promise<boolean | null> {
    return this.execute(async () => {
      const res = await AgentLimitsService.getAgentLimitsEnabled({
        path: { agentId: id },
      });
      const body = unwrapEnvelope<{ enabled?: unknown }>(res.data);
      return typeof body?.enabled === 'boolean' ? body.enabled : null;
    });
  }

  // A refused or unreachable offer throws: "nothing offered" is an answer
  // the server gives (`no_templates`), never what a failure is read as.
  getOffer(): Promise<IAgentOffer> {
    return this.execute(async () => {
      const res = await AgentsService.getMyAgentOffer();
      const offer = this.mapper.toOffer(unwrapOrThrow(res as IHeyApiResult));
      if (!offer) throw new Error('');
      return offer;
    });
  }

  // The generated client never throws: a refusal is `res.error`, the
  // server's body, which carries `code` for a 409 (QUOTA_REACHED, NAME_TAKEN,
  // NO_ROOM); a 404 is a template no longer offered, a 400 a name the server
  // will not take. Each becomes one refusal the page knows how to tell.
  createMine(input: IAgentCreateMineInput): Promise<IAgentData | null> {
    return this.execute(async () => {
      const res = (await AgentsService.createMyAgent({
        body: this.mapper.toCreateMineDto(input),
      })) as IHeyApiResult;
      if (res.error !== undefined && res.error !== null) {
        const body = res.error as { code?: unknown; message?: unknown };
        const status = res.response?.status ?? null;
        const message = typeof body.message === 'string' ? body.message : '';
        const code =
          body.code === 'QUOTA_REACHED' ||
          body.code === 'NAME_TAKEN' ||
          body.code === 'NO_ROOM'
            ? body.code
            : status === 404
              ? 'TEMPLATE_GONE'
              : status === 400
                ? 'NAME_INVALID'
                : 'FAILED';
        throw new CreateMineRefused(code, message, status);
      }
      if (res.data === undefined) throw new CreateMineRefused('FAILED');
      return this.mapper.toEntity(unwrapEnvelope(res.data));
    });
  }

  getExampleQuestions(id: string): Promise<string[] | null> {
    return this.execute(async () => {
      const res = await AgentsService.getAgentExampleQuestions({ path: { id } });
      const list = unwrapEnvelope<unknown>(res.data);
      return Array.isArray(list)
        ? list.filter((q): q is string => typeof q === 'string')
        : null;
    });
  }

  // A refused or unreachable read is thrown (RANCH-126): null is the API's
  // own "no report", and the store drops what it held on it.
  getToolState(id: string): Promise<IAgentToolState | null> {
    return this.execute(async () => {
      const res = await AgentsService.getAgentToolState({ path: { id } });
      return this.mapper.toToolState(unwrapOrThrow(res as IHeyApiResult));
    });
  }

  // RANCH-71: a refused or unreachable read is not three empty files.
  listIdentity(id: string): Promise<IIdentityFile[]> {
    return this.execute(async () => {
      const res = await FilesService.identityControllerList({ path: { agentId: id } });
      const rows = unwrapOrThrow<unknown[]>(res as IHeyApiResult) ?? [];
      return rows.map((row) => toIdentityFile(row));
    });
  }

  saveIdentity(
    id: string,
    name: IdentityFileName,
    content: string,
    ifUnmodifiedSince: string | null,
  ): Promise<IIdentityFile> {
    return this.execute(async () => {
      const res = await FilesService.identityControllerSave({
        path: { agentId: id, name },
        body: { content, ...(ifUnmodifiedSince ? { ifUnmodifiedSince } : {}) },
      });
      return toIdentityFile(unwrapOrThrow<unknown>(res as IHeyApiResult));
    });
  }
}

function toIdentityFile(raw: unknown): IIdentityFile {
  const row = (raw ?? {}) as Partial<Record<keyof IIdentityFile, unknown>>;
  const name = IDENTITY_FILE_NAMES.find((n) => n === row.name) ?? 'SOUL.md';
  return {
    name,
    content: typeof row.content === 'string' ? row.content : '',
    updatedAt: typeof row.updatedAt === 'string' ? row.updatedAt : null,
    limit: typeof row.limit === 'number' ? row.limit : null,
    reserved: typeof row.reserved === 'number' ? row.reserved : 0,
  };
}
