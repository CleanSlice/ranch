import { Injectable, OnModuleInit } from '@nestjs/common';
import type { Request } from 'express';
import type { CallerToolPolicy } from '#/mcp/interfaces/caller-tool-policy.interface';
import { McpRegistryService } from '#/mcp/services/mcp-registry.service';
import { ToolCatalogService } from '#/mcp/services/tool-catalog.service';
import { callerAgentId } from '#/mcp/tooling';
import { ISettingGateway } from '#/setting/domain/setting.gateway';
import { withLiveSettings } from '#/setting/domain/settingScope';

/**
 * The tools no agent of this installation is offered (RANCH-120):
 * `agent_defaults.hidden_tools`, a JSON array of tool names.
 *
 * Knowledge and Documents used to be rows of their own, and an operator
 * could switch one off for every agent. They are the Ranch server now, so
 * the switch has nowhere to be: the start that retires a row that was off
 * writes its tools here instead (`McpServerSeeder.retireBuiltIns`). Empty or
 * absent hides nothing, which is every installation that switched nothing
 * off.
 *
 * It takes names away from agents, the Ranch assistant included, whoever
 * the agent is answering. A person's own client is not an agent and is held
 * to the role. Only the Owner writes the key (`ownerOnlySettings.ts`): the
 * rows it stands for were the Owner's to switch.
 */
export const HIDDEN_TOOLS_GROUP = 'agent_defaults';
export const HIDDEN_TOOLS_NAME = 'hidden_tools';
export const HIDDEN_TOOLS_KEY = `${HIDDEN_TOOLS_GROUP}.${HIDDEN_TOOLS_NAME}`;

/**
 * How long a read of the list is trusted. A minute is what the runtime
 * trusts an actor's catalogue for before it asks again (CLEAN-232), so a
 * change shows on the turn it would have shown on anyway, and a tool call
 * does not cost a settings read.
 */
export const HIDDEN_TOOLS_TRUSTED_MS = 60_000;

/** The names a stored value holds: an array, or the JSON text of one. */
export function hiddenToolNames(value: unknown): string[] {
  let parsed: unknown = value;
  if (typeof parsed === 'string') {
    try {
      parsed = JSON.parse(parsed);
    } catch {
      return [];
    }
  }
  if (!Array.isArray(parsed)) return [];
  const names = parsed
    .filter((n): n is string => typeof n === 'string')
    .map((n) => n.trim())
    .filter(Boolean);
  return [...new Set(names)].sort();
}

@Injectable()
export class HiddenToolsService implements CallerToolPolicy, OnModuleInit {
  private known: { at: number; names: string[] } | null = null;

  constructor(
    private readonly settings: ISettingGateway,
    private readonly registry: McpRegistryService,
    private readonly catalog: ToolCatalogService,
  ) {}

  /** The catalogue asks every policy it was told about, for list and call alike. */
  onModuleInit(): void {
    this.catalog.addPolicy(this);
  }

  /** The hidden names, as stored now or within the last minute. */
  async names(now = Date.now()): Promise<string[]> {
    if (this.known && now - this.known.at < HIDDEN_TOOLS_TRUSTED_MS) {
      return this.known.names;
    }
    const row = await withLiveSettings(() =>
      this.settings.findByKey(HIDDEN_TOOLS_GROUP, HIDDEN_TOOLS_NAME),
    );
    const names = hiddenToolNames(row?.value);
    this.known = { at: now, names };
    return names;
  }

  /** Add names to the list. The platform's own write: nothing is kept back for it. */
  async hide(names: readonly string[]): Promise<void> {
    const row = await withLiveSettings(() =>
      this.settings.findByKey(HIDDEN_TOOLS_GROUP, HIDDEN_TOOLS_NAME),
    );
    const next = hiddenToolNames([...hiddenToolNames(row?.value), ...names]);
    await this.settings.upsert(HIDDEN_TOOLS_GROUP, HIDDEN_TOOLS_NAME, {
      valueType: 'json',
      value: next,
    });
    this.known = null;
  }

  /**
   * Null for a caller that is not an agent, and for an empty list: every
   * tool. Otherwise every registered tool but the hidden ones. A read that
   * fails is thrown: the catalogue then offers nothing, which is its rule
   * for a narrowing that cannot answer.
   */
  async allowedToolsFor(httpRequest: Request): Promise<Set<string> | null> {
    if (callerAgentId(httpRequest) === null) return null;
    const hidden = new Set(await this.names());
    if (hidden.size === 0) return null;
    return new Set(
      this.registry
        .getTools()
        .map((tool) => tool.metadata.name)
        .filter((name) => !hidden.has(name)),
    );
  }
}
