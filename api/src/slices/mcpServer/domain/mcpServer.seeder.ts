import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { OutsideAddressService } from '#/setup/outsideAddress';
import { IMcpServerGateway } from './mcpServer.gateway';
import { HiddenToolsService } from './hiddenTools';

export const RANCH_MCP_ID = 'mcp-ranch';
export const KNOWLEDGE_MCP_ID = 'mcp-knowledge';
export const CLEANSLICE_MCP_ID = 'mcp-cleanslice';
export const DOCUMENTS_MCP_ID = 'mcp-documents';

/**
 * The built-ins an agent is handed whatever its template attaches
 * (`AgentMcpResolver`): CleanSlice and Ranch, always. They are therefore
 * part of what EVERY agent is built from, the Ranch assistant included,
 * which is why only the Owner changes them (CLEAN-271,
 * `AssistantBuildService`).
 */
export const INJECTED_MCP_IDS: readonly string[] = [
  CLEANSLICE_MCP_ID,
  RANCH_MCP_ID,
];

/**
 * The rows that were the Ranch address under two more names (RANCH-120),
 * and the tools each name stood for. A row is removed at the first start of
 * this build (`retireBuiltIns`); a row an operator had switched off leaves
 * its tools hidden from agents (`HiddenToolsService`).
 */
const RETIRED_BUILT_INS: ReadonlyArray<{ id: string; tools: string[] }> = [
  { id: DOCUMENTS_MCP_ID, tools: ['query_attachment'] },
  {
    id: KNOWLEDGE_MCP_ID,
    tools: ['query_knowledge', 'list_knowledge_documents'],
  },
];

export const RETIRED_MCP_IDS: readonly string[] = RETIRED_BUILT_INS.map(
  (r) => r.id,
);

/**
 * The address every deployment was seeded with before this fix. It names a
 * host and a port that exist nowhere — not in the cluster, where the api
 * Service is `ranch-api` in `platform`, and not in the k3d local setup, whose
 * CoreDNS only aliases host.k3d.internal. Agents failed to connect and
 * silently lost list_agents, restart_agent, query_knowledge and
 * query_attachment (CLEAN-84).
 *
 * Kept as a constant because it is the *only* value healing will overwrite —
 * see ensureBuiltIn.
 */
export const LEGACY_RANCH_MCP_URL = 'http://api:3001/mcp/mcp';

/**
 * In-cluster address of this api's own MCP endpoint.
 *
 * The cross-namespace form is required: agent pods run in `agents`, the api
 * in `platform`. The port is deliberately left off, matching the address that
 * answers in the live cluster today — the Ranch and Knowledge rows were
 * corrected to it by hand and their endpoint responds (401 without a token,
 * 400 for a missing session), which is what a reachable MCP endpoint looks
 * like.
 *
 * Note `k8s/platform/api/service.yaml` in this repo declares port 3000. A
 * deployment where that is the only port needs
 * RANCH_MCP_URL=http://ranch-api.platform.svc.cluster.local:3000/mcp/mcp;
 * local development, which runs the api on the host (PORT 3333), needs
 * RANCH_MCP_URL=http://host.k3d.internal:3333/mcp/mcp — `ranch dev` passes
 * it when api/.env does not set it.
 */
export const DEFAULT_RANCH_MCP_URL =
  'http://ranch-api.platform.svc.cluster.local/mcp/mcp';

export const DEFAULT_CLEANSLICE_MCP_URL = 'https://mcp.cleanslice.org/mcp';

/**
 * What the Ranch row says about itself on the MCP servers page. Rewritten
 * on an existing row once, when the rows it absorbed are retired: until then
 * it promised management tools only.
 */
export const RANCH_MCP_DESCRIPTION =
  "Built-in MCP server hosted by this Ranch's own API, handed to every agent. Every Ranch tool comes through it: managing the Ranch, searching an agent's knowledge bases, reading a chat attachment. Who is calling decides which of them are offered. Auth uses the agent's RANCH_API_TOKEN.";

/** Every row this seeder owns. */
const BUILT_IN_MCP_IDS: readonly string[] = [RANCH_MCP_ID, CLEANSLICE_MCP_ID];

/** A built-in row, minus the fields every one of them shares. */
interface IBuiltInMcpSpec {
  id: string;
  name: string;
  description: string;
  url: string;
  authType: 'bearer' | 'none';
  authValue: string | null;
  /**
   * Overwrite an existing row's url only when it holds one of these. Absent
   * means converge unconditionally.
   */
  healOnlyFrom?: readonly string[];
}

@Injectable()
export class McpServerSeeder implements OnApplicationBootstrap {
  private readonly logger = new Logger(McpServerSeeder.name);

  constructor(
    private gateway: IMcpServerGateway,
    private config: ConfigService,
    private outside: OutsideAddressService,
    private hiddenTools: HiddenToolsService,
  ) {}

  async onApplicationBootstrap() {
    try {
      await this.ensureBuiltIns();
    } finally {
      // Whatever happened to the rows, the seed runs: what reads the list
      // after it (the start report) is waiting for this.
      await this.seedInternalHosts();
    }
  }

  /**
   * The Owner's internal host list, at first start (RANCH-79). The built-in
   * rows point at this API's own tool endpoint inside the cluster, over
   * plain http, which is exactly what the outside-address rule refuses; an
   * installation that upgrades has no list yet. So the hosts the
   * installation itself is made of go on it once: the built-in rows as they
   * stand (an operator may have corrected one in the database, and a
   * built-in cannot be changed through the product), and the addresses the
   * environment names. Never a setting or a row a person can write: that
   * would put whatever an Admin typed on the Owner's list. A list that
   * exists is never touched (`OutsideAddressService.seedInternalHosts`).
   */
  private async seedInternalHosts(): Promise<void> {
    const candidates: Array<string | null | undefined> = [
      this.config.get<string>('RANCH_MCP_URL') ?? DEFAULT_RANCH_MCP_URL,
      this.config.get<string>('PUBLIC_API_URL'),
    ];
    for (const id of BUILT_IN_MCP_IDS) {
      const row = await this.gateway.findById(id).catch(() => null);
      if (row?.builtIn) candidates.push(row.url);
    }
    await this.outside.seedInternalHosts(candidates);
  }

  private async ensureBuiltIns(): Promise<void> {
    // Operators override with RANCH_MCP_URL. Editing the DB row is not an
    // option for these entries — see ensureBuiltIn.
    const url =
      this.config.get<string>('RANCH_MCP_URL') ?? DEFAULT_RANCH_MCP_URL;

    // The Streamable HTTP endpoint lives at /mcp — the bare origin 404s
    // ("Cannot POST /"), which used to leave every agent with 0 CleanSlice
    // tools and a scary connect-failed line in its startup log.
    const cleansliceUrl =
      this.config.get<string>('CLEANSLICE_MCP_URL') ??
      DEFAULT_CLEANSLICE_MCP_URL;

    // The api-hosted entry: the registry serves every @Tool the api
    // registers from one endpoint. It used to be three rows, Ranch,
    // Knowledge and Documents, so that a template could attach one without
    // the others; all three answered with the same catalogue, and an agent
    // handed two of them was offered every tool twice (RANCH-120).
    //
    // healOnlyFrom is what keeps this fix safe to deploy. Operators have
    // already corrected the row by hand — the Ranch entry in production
    // points at a working address that is NOT this default. Converging it
    // on one value would overwrite a working endpoint with an untested one.
    // Only the known-dead legacy address is ever replaced; anything else an
    // operator put there is left alone.
    //
    // The in-cluster default joins that list only when RANCH_MCP_URL names
    // another address. Nobody chose the default for a row that holds it: the
    // seeder wrote it because the variable was unset. A local install seeded
    // that way, then given RANCH_MCP_URL, would otherwise keep an address
    // that resolves nowhere outside the cluster, and every chat would say
    // "Limited tools" until someone edited the database (RANCH-58).
    const apiHosted = {
      url,
      authType: 'bearer',
      authValue: '${RANCH_API_TOKEN}',
      healOnlyFrom:
        url === DEFAULT_RANCH_MCP_URL
          ? [LEGACY_RANCH_MCP_URL]
          : [LEGACY_RANCH_MCP_URL, DEFAULT_RANCH_MCP_URL],
    } as const;

    await this.ensureBuiltIn({
      id: RANCH_MCP_ID,
      name: 'Ranch',
      description: RANCH_MCP_DESCRIPTION,
      ...apiHosted,
    });

    await this.retireBuiltIns();

    await this.ensureBuiltIn({
      id: CLEANSLICE_MCP_ID,
      name: 'CleanSlice',
      description:
        'Built-in MCP server hosted at mcp.cleanslice.org. Exposes CleanSlice architecture documentation and helpers (get-started, list-categories, search, read-doc). Auto-attached to every agent.',
      url: cleansliceUrl,
      authType: 'none',
      authValue: null,
    });
  }

  /**
   * Remove the Knowledge and Documents rows (RANCH-120). They were the
   * Ranch address under two more names, and every agent now gets `Ranch`.
   *
   * Two choices an operator may have made are carried over, because losing
   * either on an upgrade would be an outage or a tool coming back:
   *
   * - a row that was switched off leaves its tools hidden from every agent
   *   (`agent_defaults.hidden_tools`), written before the row goes, so a
   *   start that stops in between repeats it;
   * - a row that was on, next to a Ranch row that was off, switches Ranch
   *   on: those agents reached this very catalogue through the other name,
   *   and would otherwise be handed no Ranch tool at all. This is the one
   *   place `enabled` is written, and only at the start that retires a row.
   *
   * A template that attached a row loses the attachment with it. An older
   * build seeds both rows again at start, so a rollback is whole.
   */
  private async retireBuiltIns(): Promise<void> {
    let retiredAny = false;
    for (const retired of RETIRED_BUILT_INS) {
      const row = await this.gateway.findById(retired.id);
      if (!row?.builtIn) continue;
      retiredAny = true;

      if (!row.enabled) {
        await this.hiddenTools.hide(retired.tools);
      } else {
        const ranch = await this.gateway.findById(RANCH_MCP_ID);
        if (ranch && !ranch.enabled) {
          await this.gateway.update(RANCH_MCP_ID, { enabled: true });
          this.logger.log(
            `Switched the built-in Ranch MCP server on: ${row.name} was on, and its tools are Ranch tools now`,
          );
        }
      }

      await this.gateway.delete(retired.id);
      this.logger.log(
        `Retired the built-in ${row.name} MCP server: its tools are offered through Ranch` +
          (row.enabled ? '' : ', and stay hidden from agents as it was off'),
      );
    }
    // The Ranch row said it held the management tools only.
    if (retiredAny && (await this.gateway.findById(RANCH_MCP_ID))) {
      await this.gateway.update(RANCH_MCP_ID, {
        description: RANCH_MCP_DESCRIPTION,
      });
    }
  }

  /**
   * Create the row, or repair an existing one.
   *
   * Repair is not a convenience, it is the only path there is. The api owns
   * built-in rows: PATCH /mcp-servers/:id drops everything but `enabled` and
   * `description` for a built-in, and DELETE refuses one outright, so a bad
   * URL cannot be fixed through the product at all.
   *
   * `healOnlyFrom` narrows that power to the addresses we know are dead. An
   * operator who has already put a working URL on a row — by hand, in the
   * database, because the api left them no other way — must not have it
   * replaced by a value this code merely believes in. Overwriting a working
   * endpoint is a worse failure than leaving a stale one, because it breaks
   * something that was serving traffic.
   *
   * `enabled` is never touched either, so a built-in switched off on purpose
   * does not come back after a deploy.
   *
   * Idempotent: a no-op once the row matches. Agents pick a repaired URL up
   * on their next restart, since the MCP list is baked into pod env at
   * creation.
   */
  private async ensureBuiltIn(spec: IBuiltInMcpSpec): Promise<void> {
    const existing = await this.gateway.findById(spec.id);

    if (!existing) {
      await this.gateway.create({
        ...spec,
        transport: 'streamableHttp',
        enabled: true,
        builtIn: true,
      });
      this.logger.log(`Seeded built-in ${spec.name} MCP server at ${spec.url}`);
      return;
    }

    if (existing.url === spec.url) return;

    if (spec.healOnlyFrom && !spec.healOnlyFrom.includes(existing.url)) {
      this.logger.log(
        `Left built-in ${spec.name} MCP server on its configured url ${existing.url} ` +
          `(not the known-dead address, so not ours to overwrite)`,
      );
      return;
    }

    await this.gateway.update(spec.id, { url: spec.url });
    this.logger.log(
      `Healed built-in ${spec.name} MCP server url: ${existing.url} → ${spec.url}`,
    );
  }
}
