import { ForbiddenException, HttpException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Readable, Writable } from 'stream';
import type { Response } from 'express';
import { FileController } from './file.controller';
import { OpenLinkService } from './domain/openLink.service';
import { WorkspaceFiles } from './domain/workspaceFiles';
import { SECRET_STORE_REFUSAL } from './domain/secretStorePaths';
import type { IFileGateway } from './domain/file.gateway';
import type { IAgentGateway } from '#/agent/agent/domain';
import type { IBridleGateway } from '#/bridle/domain';
import type { SyncGuardService } from './domain/syncGuard.service';

/**
 * RANCH-8, audit §2: the Files routes, for the Admin who manages the agent
 * and for the Owner alike. The audit's reproduction was `GET files/content`
 * on `data/channels/telegram.json`, which answered the bot token. Every
 * route that names a path refuses a secret store with the write-only
 * sentence (403); the list leaves them out; a selection delete leaves them
 * be; an open link is never minted for one, and one minted before the
 * change no longer opens it.
 */

const MARK = 'LEAK-MARKER-routes';
const STORED: Record<string, string> = {
  'notes.md': 'ordinary',
  'data/usage.json': '{}',
  'data/secrets/agent-1.json': MARK,
  'data/channels/telegram.json': MARK,
  'data/channels.json': MARK,
  'browser-state/admin/default.json': MARK,
};

/** `status` is the agent's; `stored` is what its workspace holds. */
function make(status?: string, stored: Record<string, string> = STORED) {
  const at = new Date('2026-12-01T10:00:00Z');
  const touched: string[] = [];
  const raw = {
    list: jest.fn(async () =>
      Object.keys(stored).map((path) => ({
        path,
        size: 1,
        updatedAt: at,
        kind: 'text' as const,
        editable: true,
      })),
    ),
    listWithEtags: jest.fn(async () =>
      Object.keys(stored).map((path) => ({ path, size: 1, etag: 'e' })),
    ),
    headEtag: jest.fn(async (_a: string, path: string) =>
      path in stored ? 'e' : null,
    ),
    readRange: jest.fn(async (_a: string, path: string) => {
      touched.push(`readRange ${path}`);
      return { path, content: stored[path], updatedAt: at };
    }),
    read: jest.fn(async (_a: string, path: string) => ({
      path,
      content: stored[path],
      updatedAt: at,
    })),
    save: jest.fn(async (_a: string, path: string) => {
      touched.push(`save ${path}`);
    }),
    delete: jest.fn(async (_a: string, path: string) => {
      touched.push(`delete ${path}`);
    }),
    deletePrefix: jest.fn(async (_a: string, path: string) => {
      touched.push(`deletePrefix ${path}`);
      return 1;
    }),
    streamRaw: jest.fn(async (_a: string, path: string) => {
      touched.push(`streamRaw ${path}`);
      return {
        body: Readable.from([Buffer.from(stored[path] ?? '')]),
        size: 1,
        contentType: 'text/plain',
        kind: 'text' as const,
      };
    }),
  };
  const jwt = new JwtService({ secret: 'test' });
  const openLinks = new OpenLinkService(jwt);
  const controller = new FileController(
    {
      findById: async (id: string) => ({ id, status }),
    } as unknown as IAgentGateway,
    new WorkspaceFiles(raw as unknown as IFileGateway),
    {} as IBridleGateway,
    {} as SyncGuardService,
    openLinks,
  );
  return { controller, touched, jwt };
}

const SPELLINGS = [
  'data/channels/telegram.json',
  'data/secrets/agent-1.json',
  'data/channels.json',
  'browser-state/admin/default.json',
  './data//Secrets/agent-1.json',
  'data%2Fsecrets%2Fagent-1.json',
  'data\\secrets\\agent-1.json',
  'DATA/CHANNELS/TELEGRAM.JSON',
];

const refusal = async (run: Promise<unknown>) => {
  const err = await run.catch((e: unknown) => e);
  return err instanceof ForbiddenException ? err.message : 'not refused';
};

const req = { user: { sub: 'user-admin', roles: ['Admin'] } } as never;

describe('Files routes and the secret stores (RANCH-8)', () => {
  it.each(SPELLINGS)(
    'GET content %p: 403 write-only, nothing read',
    async (path) => {
      const { controller, touched } = make();
      expect(await refusal(controller.read('agent-1', { path } as never))).toBe(
        SECRET_STORE_REFUSAL,
      );
      expect(touched).toEqual([]);
    },
  );

  it('PUT and DELETE content: 403, nothing written', async () => {
    const { controller, touched } = make();
    expect(
      await refusal(
        controller.save(
          'agent-1',
          'data/secrets/agent-1.json',
          { content: '{"K":"v"}' } as never,
          req,
        ),
      ),
    ).toBe(SECRET_STORE_REFUSAL);
    expect(
      await refusal(
        controller.delete(
          'agent-1',
          { path: 'data/channels.json' } as never,
          req,
        ),
      ),
    ).toBe(SECRET_STORE_REFUSAL);
    expect(
      await refusal(
        controller.delete(
          'agent-1',
          { path: 'browser-state', recursive: true } as never,
          req,
        ),
      ),
    ).toBe(SECRET_STORE_REFUSAL);
    expect(touched).toEqual([]);
  });

  it('the list leaves them out', async () => {
    const { controller } = make();
    const paths = (await controller.list('agent-1')).map((n) => n.path);
    expect(paths).toEqual(['notes.md', 'data/usage.json']);
  });

  it('a selection that names one deletes the rest and leaves the store', async () => {
    const { controller, touched } = make();
    const out = await controller.deleteSelection(
      'agent-1',
      {
        paths: ['notes.md', 'data/secrets/agent-1.json', 'data'],
        confirm: true,
      } as never,
      req,
    );
    expect(touched).toEqual(['delete notes.md', 'delete data/usage.json']);
    expect(out.deleted).toBe(2);
  });

  it('no open link is minted for one', async () => {
    const { controller } = make();
    expect(
      await refusal(
        controller.openLink('agent-1', { path: 'Data/Channels.json' } as never),
      ),
    ).toBe(SECRET_STORE_REFUSAL);
    const ok = await controller.openLink('agent-1', {
      path: 'notes.md',
    } as never);
    expect(ok.url).toContain('/files/raw?token=');
  });

  it('a link minted before the change no longer opens one: 403, nothing streamed', async () => {
    const { controller, touched, jwt } = make();
    // As OpenLinkService signed links before RANCH-8: no typ, any path.
    const old = jwt.sign(
      {
        sub: 'open-link',
        agentId: 'agent-1',
        path: 'data/channels/telegram.json',
        kind: 'text',
      },
      { expiresIn: 60 },
    );
    const res = new (class extends Writable {
      statusCode = 200;
      body: string | null = null;
      _write(_c: unknown, _e: string, cb: () => void) {
        cb();
      }
      status(code: number) {
        this.statusCode = code;
        return this;
      }
      type() {
        return this;
      }
      send(body: string) {
        this.body = body;
        return this;
      }
      setHeader() {
        return this;
      }
    })();
    await controller.raw('agent-1', old, res as unknown as Response);
    expect(res.statusCode).toBe(403);
    expect(res.body).toBe(SECRET_STORE_REFUSAL);
    expect(touched).toEqual([]);
  });

  it('an ordinary file reads as before', async () => {
    const { controller, touched } = make();
    await controller.read('agent-1', { path: 'notes.md' } as never);
    expect(touched).toEqual(['readRange notes.md']);
  });
});

/**
 * RANCH-126, FR-038: `data/access.json` is the agent's store of who is let
 * in. A running agent writes its own copy over it, so an operator's save or
 * delete is refused unless the agent is stopped: a failed one may still have
 * a pod alive. Everything else about the file stays an operator's as it was.
 */
describe('Files routes and the store of who is let in (RANCH-126)', () => {
  const STORE = 'data/access.json';
  const WITH_STORE = { 'notes.md': 'ordinary', [STORE]: '{"users":{}}' };
  const AGENT_RUNNING = {
    status: 409,
    body: {
      code: 'AGENT_RUNNING',
      message:
        'Stop the agent first: while it runs, it writes its own copy over this file.',
    },
  };
  const answerOf = async (run: Promise<unknown>) => {
    const err = await run.catch((e: unknown) => e);
    return err instanceof HttpException
      ? { status: err.getStatus(), body: err.getResponse() }
      : 'not refused';
  };
  const save = { content: '{"users":{}}' } as never;

  describe.each(['pending', 'deploying', 'running', 'unreachable', 'failed'])(
    'while the agent is %s',
    (status) => {
      it('a save and a delete answer AGENT_RUNNING (409), however the path is spelled', async () => {
        const { controller, touched } = make(status, WITH_STORE);
        for (const path of [STORE, './Data//Access.json']) {
          expect(
            await answerOf(controller.save('agent-1', path, save, req)),
          ).toEqual(AGENT_RUNNING);
          expect(
            await answerOf(
              controller.delete('agent-1', { path } as never, req),
            ),
          ).toEqual(AGENT_RUNNING);
        }
        expect(touched).toEqual([]);
      });

      it('so does the delete of a folder or of a selection that holds it, and nothing of either goes', async () => {
        const { controller, touched } = make(status, WITH_STORE);
        expect(
          await answerOf(
            controller.delete(
              'agent-1',
              { path: 'data', recursive: true } as never,
              req,
            ),
          ),
        ).toEqual(AGENT_RUNNING);
        for (const paths of [[STORE], ['notes.md', 'data']]) {
          expect(
            await answerOf(
              controller.deleteSelection(
                'agent-1',
                { paths, confirm: true } as never,
                req,
              ),
            ),
          ).toEqual(AGENT_RUNNING);
        }
        expect(touched).toEqual([]);
      });
    },
  );

  it.each(['stopped'])(
    'while the agent is %s the file is saved and deleted',
    async (status) => {
      const { controller, touched } = make(status, WITH_STORE);
      await controller.save('agent-1', STORE, save, req);
      await controller.delete('agent-1', { path: STORE } as never, req);
      await controller.delete(
        'agent-1',
        { path: 'data', recursive: true } as never,
        req,
      );
      await controller.deleteSelection(
        'agent-1',
        { paths: [STORE] } as never,
        req,
      );
      expect(touched).toEqual([
        `save ${STORE}`,
        `delete ${STORE}`,
        'delete data/access.json',
        `delete ${STORE}`,
      ]);
    },
  );

  it('a running agent keeps every other save and delete, and a folder that does not hold the file', async () => {
    const { controller, touched } = make('running');
    await controller.save('agent-1', 'notes.md', save, req);
    await controller.delete('agent-1', { path: 'notes.md' } as never, req);
    await controller.delete(
      'agent-1',
      { path: 'data', recursive: true } as never,
      req,
    );
    await controller.deleteSelection(
      'agent-1',
      { paths: ['data'] } as never,
      req,
    );
    expect(touched).toEqual([
      'save notes.md',
      'delete notes.md',
      'delete data/usage.json',
      'delete data/usage.json',
    ]);
  });

  it('an operator lists and reads it while the agent runs', async () => {
    const { controller, touched } = make('running', WITH_STORE);
    expect((await controller.list('agent-1')).map((n) => n.path)).toEqual([
      'notes.md',
      STORE,
    ]);
    await controller.read('agent-1', { path: STORE } as never);
    expect(touched).toEqual([`readRange ${STORE}`]);
  });
});
