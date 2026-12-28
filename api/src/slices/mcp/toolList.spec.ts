/**
 * The list of the Ranch server's tools, for people: `docs/mcp-tools.md`
 * (RANCH-120, `docs/adr/one-tool-server.md`).
 *
 * Nobody had described the tools one by one, and a list written by hand is
 * wrong after the next tool. So the file is produced from what the code
 * declares, and this spec fails when the two differ. Run it with
 * `UPDATE_TOOL_LIST=1` to write the file:
 *
 *   cd api && UPDATE_TOOL_LIST=1 NODE_OPTIONS=--experimental-vm-modules \
 *     npx jest src/slices/mcp/toolList.spec.ts
 */
import 'reflect-metadata';
import {
  existsSync,
  readFileSync,
  readdirSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { MCP_TOOL_METADATA_KEY, type ToolMetadata } from './decorators';
import { toolAudienceOf } from './decorators/tool-audience.decorator';
import { orderedTopics } from './decorators/topics';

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

const SLICES = join(__dirname, '..');
const DOC = join(__dirname, '..', '..', '..', '..', 'docs', 'mcp-tools.md');

interface IListedTool {
  name: string;
  title: string;
  topic: string;
  audience: string;
  effect: string;
}

function toolFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      if (entry !== 'node_modules') out.push(...toolFiles(full));
    } else if (entry.endsWith('.tool.ts')) {
      out.push(full);
    }
  }
  return out.sort();
}

/** Every `@Tool` method, read off the classes the way the registry reads them. */
function discover(): IListedTool[] {
  const found: IListedTool[] = [];
  for (const file of toolFiles(SLICES)) {
    // eslint-disable-next-line @typescript-eslint/no-require-imports, @typescript-eslint/no-var-requires
    const mod = require(file) as Record<string, unknown>;
    for (const exported of Object.values(mod)) {
      if (typeof exported !== 'function' || !exported.prototype) continue;
      const proto = exported.prototype as Record<string, unknown>;
      for (const method of Object.getOwnPropertyNames(proto)) {
        if (method === 'constructor') continue;
        // The descriptor, not a read: a getter must not run without `this`.
        const ref = Object.getOwnPropertyDescriptor(proto, method)
          ?.value as unknown;
        if (typeof ref !== 'function') continue;
        const metadata = Reflect.getMetadata(MCP_TOOL_METADATA_KEY, ref) as
          | ToolMetadata
          | undefined;
        if (!metadata) continue;
        found.push({
          name: metadata.name,
          title: metadata.title ?? '',
          topic: metadata.topic ?? 'platform',
          audience: toolAudienceOf(exported, ref) ?? '',
          effect: metadata.destructive
            ? 'write, asks to confirm'
            : metadata.effect,
        });
      }
    }
  }
  return found;
}

const cell = (text: string): string => text.replace(/\|/g, '\\|');

function render(tools: IListedTool[]): string {
  const lines = [
    '# Tools of the Ranch server',
    '',
    'Every tool the Ranch tool server registers, as the code declares it.',
    'This file is written by `api/src/slices/mcp/toolList.spec.ts`, which',
    'fails when it falls behind: do not edit it by hand.',
    '',
    'A caller is never offered all of them. Who is calling decides: see',
    '[mcp.md](mcp.md), and [agent-tools.md](agent-tools.md) for what each',
    'word in the "For" column admits.',
    '',
    `${tools.length} tools.`,
  ];
  for (const topic of orderedTopics()) {
    const rows = tools
      .filter((tool) => tool.topic === topic.key)
      .sort((a, b) => a.name.localeCompare(b.name));
    if (rows.length === 0) continue;
    lines.push(
      '',
      `## ${topic.title}`,
      '',
      '| Tool | What it does | For | Effect |',
      '|---|---|---|---|',
      ...rows.map(
        (tool) =>
          `| \`${tool.name}\` | ${cell(tool.title)} | ${tool.audience} | ${tool.effect} |`,
      ),
    );
  }
  return `${lines.join('\n')}\n`;
}

const namesIn = (text: string): string[] =>
  [...text.matchAll(/^\| `([a-z0-9_]+)` \|/gm)].map((match) => match[1]);

describe('docs/mcp-tools.md', () => {
  const tools = discover();
  const expected = render(tools);

  it('lists every tool under a topic the panel knows', () => {
    expect(namesIn(expected).sort()).toEqual(
      tools.map((tool) => tool.name).sort(),
    );
  });

  it('is what the registered tools say', () => {
    if (process.env.UPDATE_TOOL_LIST === '1') {
      writeFileSync(DOC, expected);
      return;
    }
    const actual = existsSync(DOC)
      ? readFileSync(DOC, 'utf8').replace(/\r\n/g, '\n')
      : '';
    const listed = new Set(namesIn(actual));
    const declared = new Set(namesIn(expected));
    // The short answer first; the full difference follows from `toBe`.
    expect({
      missingFromTheFile: [...declared].filter((name) => !listed.has(name)),
      noLongerATool: [...listed].filter((name) => !declared.has(name)),
      toUpdate: 'run this spec with UPDATE_TOOL_LIST=1',
    }).toEqual({
      missingFromTheFile: [],
      noLongerATool: [],
      toUpdate: 'run this spec with UPDATE_TOOL_LIST=1',
    });
    expect(actual).toBe(expected);
  });
});
