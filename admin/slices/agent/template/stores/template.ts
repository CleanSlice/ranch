import { createServiceGetter } from '#common/composables/createServiceGetter';
import type {
  ICreateTemplateData,
  ITemplateData,
  IUpdateTemplateData,
  TemplateAudienceTypes,
  TemplateService,
} from '#template/domain';
import { templateInput } from '#template/utils/templateForm';

// Re-export the domain types so consumers importing them from
// `#template/stores/template` (template Form, templateList/Create/Edit
// Providers, agent Form, rancher store, …) keep working.
export type {
  ICreateTemplateData,
  IRestartAgentsResult,
  ITemplateData,
  ITemplateResources,
  IUpdateTemplateData,
  ITemplateCreator,
  ITemplateUserAgent,
  TemplateAudienceTypes,
} from '#template/domain';
export { TemplateAudienceHasUserAgents } from '#template/domain';

const getService = createServiceGetter<TemplateService>('$templateService');

export const useTemplateStore = defineStore('template', () => {
  // A template lives here once (docs/state.md): the list fetch replaces the
  // collection, every single-entity call upserts into it, and the list and
  // the detail page read the same record by id.
  const templates = ref<ITemplateData[]>([]);

  function byId(id: string): ITemplateData | undefined {
    return templates.value.find((t) => t.id === id);
  }

  function upsert(template: ITemplateData): ITemplateData {
    const i = templates.value.findIndex((t) => t.id === template.id);
    if (i === -1) templates.value = [template, ...templates.value];
    else templates.value.splice(i, 1, template);
    return template;
  }

  async function fetchAll() {
    templates.value = await getService().findAll();
    return templates.value;
  }

  async function fetchById(id: string) {
    const found = await getService().findById(id);
    return found ? upsert(found) : null;
  }

  async function create(data: ICreateTemplateData) {
    return upsert(await getService().create(data));
  }

  async function update(id: string, data: IUpdateTemplateData) {
    return upsert(await getService().update(id, data));
  }

  async function remove(id: string) {
    await getService().remove(id);
    templates.value = templates.value.filter((t) => t.id !== id);
  }

  async function setSkills(id: string, skillIds: string[]) {
    return upsert(await getService().setSkills(id, skillIds));
  }

  async function setMcps(id: string, mcpServerIds: string[]) {
    return upsert(await getService().setMcps(id, mcpServerIds));
  }

  async function setTools(id: string, toolNames: string[] | null) {
    return upsert(await getService().setTools(id, toolNames));
  }

  /**
   * A private copy, whole or none (RANCH-117): a leftover would keep the name
   * the next try needs, and without its tool limit it has every tool. The
   * limit goes first, for a leftover that cannot be removed either.
   */
  async function duplicate(source: ITemplateData) {
    const copy = await create({ ...templateInput(source), name: `${source.name} copy` });
    try {
      if (source.toolAllowlist !== null) await setTools(copy.id, source.toolAllowlist);
      if (source.skillIds.length) await setSkills(copy.id, source.skillIds);
      if (source.mcpServerIds.length) await setMcps(copy.id, source.mcpServerIds);
    } catch (err) {
      await remove(copy.id).catch(() => {
        const reason = err instanceof Error ? err.message : '';
        throw new Error(
          `“${copy.name}” is unfinished and could not be removed. Delete it: it may have more tools than the original. ${reason}`,
        );
      });
      throw err;
    }
    return copy;
  }

  // Restart every agent using this template. The endpoint lives on the agent
  // controller (to avoid TemplateModule ↔ AgentModule circular deps) — the
  // service wraps it so UI components don't need to import AgentsService.
  function restartAgents(templateId: string) {
    return getService().restartAgents(templateId);
  }

  /**
   * Change who sees it (RANCH-61). Not optimistic: lowering it from users
   * may come back asking about the Users' agents (TemplateAudienceHasUserAgents),
   * and the list must not show an audience the API did not save.
   */
  async function setAudience(
    id: string,
    audience: TemplateAudienceTypes,
    opts?: { agents?: 'keep' | 'deny'; version?: string },
  ) {
    return upsert(await getService().setAudience(id, audience, opts));
  }

  return {
    templates,
    byId,
    fetchAll,
    fetchById,
    create,
    update,
    remove,
    setSkills,
    setMcps,
    setTools,
    duplicate,
    restartAgents,
    setAudience,
  };
});
