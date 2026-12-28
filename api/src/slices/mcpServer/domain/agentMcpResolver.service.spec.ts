import { AgentMcpResolver } from './agentMcpResolver.service';
import {
  CLEANSLICE_MCP_ID,
  DOCUMENTS_MCP_ID,
  KNOWLEDGE_MCP_ID,
  RANCH_MCP_ID,
} from './mcpServer.seeder';
import type { IMcpServerData } from './mcpServer.types';

/**
 * Which MCP servers an agent gets used to be decided twice, by two copies of
 * this logic that disagreed: the runtime-facing endpoint injected Documents
 * and forgot CleanSlice, while the path that actually writes MCP_SERVERS_B64
 * injected CleanSlice and forgot Documents. Production showed exactly that —
 * the pod booted with CleanSlice alone while the endpoint answered Documents
 * alone, so query_attachment never reached an agent (CLEAN-87).
 *
 * These pin the canonical set. Both call sites now run this one function, so
 * a future gap can only be a gap in both at once.
 *
 * And since RANCH-120 the set holds one server of Ranch's own. Ranch,
 * Knowledge and Documents were one address under three names, and an agent
 * handed two of them was offered every tool twice.
 */
const RANCH_URL = 'http://ranch-api.example.com/mcp/mcp';

function server(
  id: string,
  enabled = true,
  url = `http://${id}`,
): IMcpServerData {
  return { id, name: id, url, enabled } as IMcpServerData;
}

/** The rows of a database from before RANCH-120: three names, one address. */
const before = (off: string[] = []) => [
  server(CLEANSLICE_MCP_ID),
  ...[RANCH_MCP_ID, DOCUMENTS_MCP_ID, KNOWLEDGE_MCP_ID].map((id) =>
    server(id, !off.includes(id), RANCH_URL),
  ),
];

function build(opts: {
  templateServerIds?: string[];
  rows?: IMcpServerData[];
  template?: unknown;
}) {
  const rows = new Map(
    (opts.rows ?? [server(CLEANSLICE_MCP_ID), server(RANCH_MCP_ID)]).map(
      (r) => [r.id, r],
    ),
  );

  const templateGateway = {
    findById: () =>
      Promise.resolve(
        opts.template === null
          ? null
          : { mcpServerIds: opts.templateServerIds ?? [] },
      ),
  };
  const mcpServerGateway = {
    findById: (id: string) => Promise.resolve(rows.get(id) ?? null),
    findByIds: (ids: string[]) =>
      Promise.resolve(ids.map((i) => rows.get(i)).filter(Boolean)),
  };

  return new AgentMcpResolver(
    templateGateway as never,
    mcpServerGateway as never,
  );
}

const idsOf = (rows: IMcpServerData[]) => rows.map((r) => r.id).sort();
const ALWAYS_ON = [CLEANSLICE_MCP_ID, RANCH_MCP_ID].sort();

describe('AgentMcpResolver', () => {
  it('gives every agent both always-on built-ins', async () => {
    // The whole point of CLEAN-87: neither list may be missing one of these.
    const out = await build({}).resolveForAgent({ templateId: 't1' });

    expect(idsOf(out)).toEqual(ALWAYS_ON);
  });

  it('keeps the template’s own enabled servers', async () => {
    const resolver = build({
      templateServerIds: ['mcp-bakery'],
      rows: [
        server('mcp-bakery'),
        server(CLEANSLICE_MCP_ID),
        server(RANCH_MCP_ID),
      ],
    });
    const out = await resolver.resolveForAgent({ templateId: 't1' });

    expect(idsOf(out)).toContain('mcp-bakery');
  });

  it('drops a template server an operator disabled', async () => {
    const resolver = build({
      templateServerIds: ['mcp-bakery'],
      rows: [
        server('mcp-bakery', false),
        server(CLEANSLICE_MCP_ID),
        server(RANCH_MCP_ID),
      ],
    });
    const out = await resolver.resolveForAgent({ templateId: 't1' });

    expect(idsOf(out)).not.toContain('mcp-bakery');
  });

  it('omits a built-in that is disabled globally', async () => {
    const resolver = build({
      rows: [server(CLEANSLICE_MCP_ID), server(RANCH_MCP_ID, false)],
    });
    const out = await resolver.resolveForAgent({ templateId: 't1' });

    expect(idsOf(out)).toEqual([CLEANSLICE_MCP_ID]);
  });

  it('never lists a built-in twice when the template already attaches it', async () => {
    const resolver = build({ templateServerIds: [RANCH_MCP_ID] });
    const out = await resolver.resolveForAgent({ templateId: 't1' });

    expect(out.filter((r) => r.id === RANCH_MCP_ID)).toHaveLength(1);
  });

  it('still returns the always-on built-ins when the template is gone', async () => {
    // A missing template used to return [] on the endpoint path, which would
    // silently strip an agent of every tool.
    const resolver = build({ template: null });
    const out = await resolver.resolveForAgent({ templateId: 'missing' });

    expect(idsOf(out)).toEqual(ALWAYS_ON);
  });

  describe('one server of Ranch’s own (RANCH-120)', () => {
    it('hands out neither Knowledge nor Documents, also while the rows still exist', async () => {
      // The start of the build removes them; a request served before that
      // reads them in the table.
      const out = await build({ rows: before() }).resolveForAgent({
        templateId: 't1',
      });

      expect(idsOf(out)).toEqual(ALWAYS_ON);
    });

    it('leaves them out when the template still attaches them', async () => {
      const resolver = build({
        rows: before(),
        templateServerIds: [DOCUMENTS_MCP_ID, KNOWLEDGE_MCP_ID, RANCH_MCP_ID],
      });
      const out = await resolver.resolveForAgent({ templateId: 't1' });

      expect(idsOf(out)).toEqual(ALWAYS_ON);
    });

    it('never hands an agent two servers with one address', async () => {
      const resolver = build({
        rows: before(),
        templateServerIds: [DOCUMENTS_MCP_ID, KNOWLEDGE_MCP_ID],
      });
      const out = await resolver.resolveForAgent({ templateId: 't1' });

      const urls = out.map((r) => r.url);
      expect(new Set(urls).size).toBe(urls.length);
    });
  });
});
