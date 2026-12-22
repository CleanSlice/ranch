import { GrowthService } from '#api/data';
import type {
  GrowthActivityDto,
  GrowthActivityInputDto,
  GrowthActivityPatchDto,
  GrowthGoalDto,
  GrowthPageDto,
  GrowthTrackerRowDto,
} from '#api/data';
import { unwrapEnvelope } from '#common/data/unwrapEnvelope';

export type GrowthPeriod = 'goal' | 'week';

interface HeyApiResult {
  data?: unknown;
  error?: unknown;
  response?: { status?: number; headers?: unknown };
}

/**
 * Hey API's client never throws: a failed call comes back with `error`, the
 * response body. A refused body carries `message` (a string, or the
 * validation pipe's list of them).
 */
function unwrap<T>(res: HeyApiResult, action: string): T {
  const err = res.error;
  if (err !== undefined && err !== null) {
    const message = (err as { message?: unknown }).message;
    if (typeof message === 'string' && message) throw new Error(message);
    if (Array.isArray(message) && message.length) throw new Error(message.join(' '));
    const status = res.response?.status;
    throw new Error(status ? `${action} failed: HTTP ${status}` : `${action} failed: could not reach the API.`);
  }
  return unwrapEnvelope<T>(res.data) as T;
}

const POLL_MS = 3000;

/**
 * The Growth page (RANCH-89) is one answer, held once here (docs/state.md):
 * every card renders from `page`; edits patch it with a rollback.
 */
export const useGrowthStore = defineStore('growth', () => {
  const page = ref<GrowthPageDto | null>(null);
  const period = ref<GrowthPeriod>('goal');
  let poll: ReturnType<typeof setTimeout> | null = null;

  async function load(next: GrowthPeriod = period.value) {
    period.value = next;
    const res = await GrowthService.getGrowth({ query: { period: next } });
    page.value = unwrap<GrowthPageDto>(res, 'Loading Growth');
    return page.value;
  }

  async function saveGoal(goal: GrowthGoalDto) {
    const res = await GrowthService.putGrowthGoal({ body: goal });
    page.value = unwrap<GrowthPageDto>(res, 'Saving the goal');
    // The goal answer is the goal period; reload when another one is shown.
    if (period.value !== 'goal') await load();
  }

  /** Changes a tracker row in place; returns the rollback. */
  function patchWeek(monday: string, partial: Partial<GrowthTrackerRowDto>): () => void {
    const row = page.value?.tracker.find((r) => r.monday === monday);
    if (!row) return () => {};
    const before = { ...row };
    Object.assign(row, partial);
    return () => {
      const now = page.value?.tracker.find((r) => r.monday === monday);
      if (now) Object.assign(now, before);
    };
  }

  async function saveWeek(monday: string, body: { plan?: number | null; note?: string | null }) {
    const rollback = patchWeek(monday, body);
    try {
      const res = await GrowthService.patchGrowthWeek({ path: { monday }, body });
      const row = unwrap<GrowthTrackerRowDto>(res, 'Saving the week');
      patchWeek(monday, row);
      // A plan moves the headline, the chart and the statuses: read them again.
      if (body.plan !== undefined) await load();
      return row;
    } catch (e) {
      rollback();
      throw e;
    }
  }

  async function addActivity(body: GrowthActivityInputDto) {
    const res = await GrowthService.createGrowthActivity({ body });
    const activity = unwrap<GrowthActivityDto>(res, 'Logging the activity');
    await load();
    return activity;
  }

  async function updateActivity(id: string, body: GrowthActivityPatchDto) {
    const res = await GrowthService.updateGrowthActivity({ path: { id }, body });
    const activity = unwrap<GrowthActivityDto>(res, 'Saving the activity');
    await load();
    return activity;
  }

  async function removeActivity(id: string) {
    const list = page.value?.activities;
    const index = list?.findIndex((a) => a.id === id) ?? -1;
    const removed = index >= 0 && list ? list.splice(index, 1)[0] : null;
    try {
      unwrap(await GrowthService.deleteGrowthActivity({ path: { id } }), 'Removing the activity');
    } catch (e) {
      if (removed && list) list.splice(index, 0, removed);
      throw e;
    }
  }

  /** Starts a collection and polls the page while it runs. 409 is "already running": busy too. */
  async function refresh() {
    const res = (await GrowthService.collectGrowth()) as HeyApiResult;
    if (res.response?.status !== 409) unwrap(res, 'Starting the collection');
    if (page.value) page.value.collecting = true;
    schedulePoll();
  }

  function schedulePoll() {
    if (poll) clearTimeout(poll);
    poll = setTimeout(async () => {
      poll = null;
      try {
        await load();
      } finally {
        if (page.value?.collecting) schedulePoll();
      }
    }, POLL_MS);
  }

  function stopPolling() {
    if (poll) clearTimeout(poll);
    poll = null;
  }

  /** The tracker as a CSV file, fetched with the session's client. */
  async function exportCsv() {
    const res = (await GrowthService.exportGrowthCsv({ responseType: 'blob' } as never)) as HeyApiResult;
    if (res.error) unwrap(res, 'Exporting');
    const headers = (res.response?.headers ?? {}) as Record<string, unknown>;
    const disposition = String(headers['content-disposition'] ?? '');
    const name = /filename="([^"]+)"/.exec(disposition)?.[1] ?? 'growth.csv';
    const blob = res.data instanceof Blob ? res.data : new Blob([String(res.data ?? '')], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = name;
    link.click();
    URL.revokeObjectURL(url);
  }

  return {
    page,
    period,
    load,
    saveGoal,
    patchWeek,
    saveWeek,
    addActivity,
    updateActivity,
    removeActivity,
    refresh,
    stopPolling,
    exportCsv,
  };
});
