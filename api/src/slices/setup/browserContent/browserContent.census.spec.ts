/**
 * Every handler that writes the response itself is filed here (RANCH-79).
 *
 * A handler that takes the raw response (`@Res()`) leaves the JSON envelope
 * and sends whatever it likes under whatever type it likes. When the bytes
 * are stored or uploaded content, that is how a file becomes a page of this
 * origin. So each such handler either sends through `#/setup/browserContent`
 * or is listed below with the reason it sends no stored bytes.
 *
 * The handlers are found by reading the source: a new one fails this spec
 * until it goes through the helper or is filed.
 */
import { readFileSync, readdirSync } from 'fs';
import { join, relative, sep } from 'path';
import * as ts from 'typescript';

const SRC = join(__dirname, '..', '..', '..');

/** What sends through the rule. */
const HELPER_CALL = /\b(sendStoredContent|sendDownload)\(/;

/** Handlers that go through the helper, and what each sends. */
const THROUGH_HELPER: Record<string, string> = {
  'slices/reins/source/source.controller.ts#SourceController.content':
    'a knowledge source as it was uploaded',
  'slices/reins/source/source.controller.ts#SourceController.exportSources':
    'a zip of knowledge sources',
  'slices/bridle/bridle.controller.ts#BridleController.downloadAttachment':
    'a chat attachment as it was uploaded',
  'slices/bridle/bridle.controller.ts#BridleController.openCitedSource':
    'a cited knowledge source as it was uploaded',
  'slices/agent/file/file.controller.ts#FileController.raw':
    'a workspace file behind an open link',
  'slices/agent/file/file.controller.ts#FileController.exportZip':
    'a zip of the workspace',
  'slices/agent/file/file.controller.ts#FileController.exportSelection':
    'a zip of a selection of the workspace',
  'slices/agent/file/fileProposal.controller.ts#FileProposalController.content':
    'the proposed content of a file, written by an agent',
  'slices/agent/file/fileProposal.controller.ts#FileProposalController.diff':
    'a diff of stored and proposed content',
  'slices/agent/templateInstall/templateExport.controller.ts#TemplateExportController.download':
    'a zip of a template',
  'slices/chat/chat.controller.ts#ChatController.export':
    'a transcript as json, markdown or csv',
  'slices/chat/myChat.controller.ts#MyChatController.export':
    'a person’s own transcript as json, markdown or csv',
  'slices/integration/integration.extension.controller.ts#IntegrationExtensionController.download':
    'a zip of the browser extension',
};

const MCP_TRANSPORT =
  'the MCP transport: JSON-RPC answers and server-sent events written by the protocol library, no stored bytes';

/** Handlers that write the response and send no stored bytes. */
const EXEMPT: Record<string, string> = {
  'slices/mcp/transport/sse.controller.factory.ts#SseController.sse':
    MCP_TRANSPORT,
  'slices/mcp/transport/sse.controller.factory.ts#SseController.messages':
    MCP_TRANSPORT,
  'slices/mcp/transport/sse.controller.factory.ts#SseController.debugSessions':
    'a JSON list of open transport sessions, built by the handler; no stored bytes',
  'slices/mcp/transport/streamable-http.controller.factory.ts#StreamableHttpController.handlePostRequest':
    MCP_TRANSPORT,
  'slices/mcp/transport/streamable-http.controller.factory.ts#StreamableHttpController.handleGetRequest':
    MCP_TRANSPORT,
  'slices/mcp/transport/streamable-http.controller.factory.ts#StreamableHttpController.handleDeleteRequest':
    MCP_TRANSPORT,
  'slices/mcpServer/oauth/mcpOauth.controller.ts#McpOauthController.callback':
    'a page the API renders itself, under its own nonce policy and nosniff; no stored bytes',
};

interface IHandler {
  key: string;
  /** `@Res({ passthrough: true })`: Nest still sends what the handler returns. */
  passthrough: boolean;
  /** The handler writes a body through the response it took. */
  writes: boolean;
  throughHelper: boolean;
}

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    if (entry.name === 'node_modules') return [];
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    return entry.name.endsWith('.ts') && !entry.name.endsWith('.spec.ts')
      ? [path]
      : [];
  });
}

const rel = (path: string) => relative(SRC, path).split(sep).join('/');

/** The `@Res()` / `@Response()` decorator of a parameter, if it has one. */
function responseDecorator(
  param: ts.ParameterDeclaration,
): ts.Decorator | null {
  for (const decorator of ts.getDecorators(param) ?? []) {
    const call = decorator.expression;
    if (!ts.isCallExpression(call) || !ts.isIdentifier(call.expression)) {
      continue;
    }
    if (call.expression.text === 'Res' || call.expression.text === 'Response') {
      return decorator;
    }
  }
  return null;
}

function className(node: ts.Node): string {
  for (let at = node.parent; at; at = at.parent) {
    if (ts.isClassLike(at)) return at.name?.text ?? 'anonymous';
  }
  return 'anonymous';
}

function handlersOf(file: string): IHandler[] {
  const text = readFileSync(file, 'utf8');
  if (!/@Res(ponse)?\(/.test(text)) return [];
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const found: IHandler[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isMethodDeclaration(node)) {
      for (const param of node.parameters) {
        const decorator = responseDecorator(param);
        if (!decorator) continue;
        const name = ts.isIdentifier(param.name) ? param.name.text : 'res';
        const body = node.body?.getText(source) ?? '';
        const passthrough = /passthrough:\s*true/.test(
          decorator.getText(source),
        );
        const writesBody = new RegExp(
          `\\b${name}\\s*\\.\\s*(end|send|write|json|sendFile|download|pipe)\\(` +
            `|\\.pipe\\(\\s*${name}\\b|pipeline\\([^;]*\\b${name}\\s*\\)`,
        ).test(body);
        found.push({
          key: `${rel(file)}#${className(node)}.${node.name.getText(source)}`,
          passthrough,
          // Without passthrough Nest sends nothing: the handler writes.
          writes: !passthrough || writesBody,
          throughHelper: HELPER_CALL.test(body),
        });
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

const files = sourceFiles(SRC);
const handlers = files.flatMap(handlersOf);
const writers = handlers.filter((h) => h.writes);

describe('every handler that writes the response itself', () => {
  it('is found by reading the source', () => {
    expect(files.length).toBeGreaterThan(500);
    expect(handlers.length).toBeGreaterThan(25);
    const keys = handlers.map((h) => h.key);
    expect(keys).toContain(
      'slices/reins/source/source.controller.ts#SourceController.content',
    );
    // A response taken with passthrough to set a status, a header or a
    // cookie is read too, and is not a writer.
    const login = handlers.find(
      (h) =>
        h.key === 'slices/user/auth/auth.controller.ts#AuthController.login',
    );
    expect(login).toEqual(
      expect.objectContaining({ passthrough: true, writes: false }),
    );
  });

  it('goes through the helper, or is filed with the reason it sends no stored bytes', () => {
    const unfiled = writers
      .filter((h) => !h.throughHelper && !(h.key in EXEMPT))
      .map((h) => h.key);
    expect(unfiled).toEqual([]);
  });

  it('is filed as through the helper exactly when it is', () => {
    expect(
      writers
        .filter((h) => h.throughHelper)
        .map((h) => h.key)
        .sort(),
    ).toEqual(Object.keys(THROUGH_HELPER).sort());
  });

  it('is not both through the helper and exempt', () => {
    expect(writers.filter((h) => h.throughHelper && h.key in EXEMPT)).toEqual(
      [],
    );
  });

  it('keeps no filing for a handler that is gone', () => {
    const present = new Set(writers.map((h) => h.key));
    expect(
      [...Object.keys(THROUGH_HELPER), ...Object.keys(EXEMPT)].filter(
        (key) => !present.has(key),
      ),
    ).toEqual([]);
  });

  it('gives a reason for every filing', () => {
    for (const reason of [
      ...Object.values(THROUGH_HELPER),
      ...Object.values(EXEMPT),
    ]) {
      expect(reason.length).toBeGreaterThan(10);
    }
  });
});

describe('no handler sends bytes another way', () => {
  // A file answered without `@Res()` would not be read above.
  const OTHER_WAYS =
    /\bStreamableFile\b|\.sendFile\(|\breq\.res\b|@Header\(\s*['"]Content-(Type|Disposition)['"]/;

  it('no source returns a StreamableFile, sends a file, or sets a content type by decorator', () => {
    const found = files
      .filter((file) => OTHER_WAYS.test(readFileSync(file, 'utf8')))
      .map(rel);
    expect(found).toEqual([]);
  });
});

describe('the helper is the only place that decides', () => {
  it('no handler sets nosniff or the sandbox policy by hand', () => {
    const byHand = files
      .filter((file) => /\.controller\.ts$/.test(file))
      .filter((file) => {
        const text = readFileSync(file, 'utf8');
        return (
          /['"]X-Content-Type-Options['"]/.test(text) ||
          /['"]sandbox; default-src/.test(text)
        );
      })
      .map(rel);
    // The OAuth callback page is the API's own page: it sets a nonce policy.
    expect(byHand).toEqual(['slices/mcpServer/oauth/mcpOauth.controller.ts']);
  });
});
