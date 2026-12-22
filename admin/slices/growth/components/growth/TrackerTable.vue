<script setup lang="ts">
import { toast } from 'vue-sonner';
import { GrowthWeekStatus, type GrowthPageDto, type GrowthTrackerRowDto } from '#api/data';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '#theme/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '#theme/components/ui/table';
import { formatCalendarDay, formatClock, formatDateTime, formatNumber, formatPercent } from '#common/utils/format';
import { signed } from '#growth/utils/progress';

const props = defineProps<{ page: GrowthPageDto }>();
const store = useGrowthStore();

const today = computed(() => props.page.goal?.today ?? '');
const isCurrent = (r: GrowthTrackerRowDto) => r.monday <= today.value && today.value <= r.sunday;
const isFuture = (r: GrowthTrackerRowDto) => r.monday > today.value;
const dash = (v: number | null) => (v === null ? '—' : formatNumber(v));

const STATUS: Record<GrowthWeekStatus, { label: string; tone: string }> = {
  [GrowthWeekStatus.ON_TRACK]: { label: 'On track', tone: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300' },
  [GrowthWeekStatus.BEHIND]: { label: 'Behind', tone: 'bg-red-50 text-red-700 dark:bg-red-950 dark:text-red-300' },
  [GrowthWeekStatus.IN_PROGRESS]: { label: 'In progress', tone: 'bg-blue-50 text-blue-700 dark:bg-blue-950 dark:text-blue-300' },
};
const statusText = (r: GrowthTrackerRowDto) =>
  r.status && r.actual !== null && r.plan !== null ? `${STATUS[r.status].label} · ${signed(r.actual - r.plan)}` : r.status ? STATUS[r.status].label : '';

const range = (r: GrowthTrackerRowDto) => `${formatCalendarDay(r.monday)} – ${formatCalendarDay(r.sunday)}`;

async function save(row: GrowthTrackerRowDto, kind: 'plan' | 'note', value: number | string | null) {
  try {
    await store.saveWeek(row.monday, kind === 'plan' ? { plan: value as number | null } : { note: value as string | null });
    toast.success(`Saved ${row.week} ${kind} · visible to everyone with Growth access`);
  } catch (e) {
    toast.error((e as Error).message);
  }
}

const SOURCE_LABELS = { github_stars: 'GitHub stars', github_traffic: 'GitHub traffic', site: 'Site analytics', npm: 'npm' } as const;
const sources = computed(() => props.page.sources.filter((s) => s.connected || s.source !== 'github_traffic'));
</script>

<template>
  <Card class="gap-3 overflow-hidden pb-0" data-growth-tracker>
    <CardHeader class="flex flex-row flex-wrap items-start justify-between gap-2">
      <div>
        <CardTitle class="text-base">Weekly tracker</CardTitle>
        <CardDescription class="text-xs">
          Weeks run Monday–Sunday. Click a plan figure or a note to edit it; everything else is collected.
        </CardDescription>
      </div>
      <span class="text-muted-foreground text-xs">Plan and notes save as you leave the field</span>
    </CardHeader>
    <CardContent class="overflow-x-auto px-0">
      <Table class="min-w-[1060px]">
        <TableHeader>
          <TableRow class="bg-muted/50 text-xs [&>th]:h-auto [&>th]:px-2.5 [&>th]:py-2 [&>th]:whitespace-normal [&>th:first-child]:pl-6 [&>th:last-child]:pr-6">
            <TableHead class="pl-6">Week</TableHead>
            <TableHead class="w-24 text-right">Plan, cum.</TableHead>
            <TableHead class="w-24 text-right">Actual, cum. (week)</TableHead>
            <TableHead>Status</TableHead>
            <TableHead class="w-20 text-right">GitHub visitors*</TableHead>
            <TableHead class="text-right">Conv.</TableHead>
            <TableHead class="w-20 text-right">Site visitors</TableHead>
            <TableHead class="w-20 text-right">Clicks → GH</TableHead>
            <TableHead>Top source</TableHead>
            <TableHead class="text-right">npm</TableHead>
            <TableHead class="min-w-56 pr-6">Notes</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          <TableRow
            v-for="r in page.tracker"
            :key="r.monday"
            :class="{ 'bg-orange-50/70 dark:bg-orange-950/30': isCurrent(r), 'text-muted-foreground': isFuture(r) }"
            :aria-current="isCurrent(r) ? 'true' : undefined"
            class="[&>td]:px-2.5 [&>td]:py-2 [&>td:first-child]:pl-6 [&>td:last-child]:pr-6"
          >
            <TableCell class="pl-6">
              <div :class="{ 'font-semibold': isCurrent(r) }">{{ r.week }}</div>
              <div class="text-muted-foreground text-xs">{{ range(r) }}</div>
            </TableCell>
            <TableCell>
              <GrowthEditCell kind="plan" :value="r.plan" :label="`${r.week} plan, cumulative`" @save="save(r, 'plan', $event)" />
            </TableCell>
            <TableCell class="text-right tabular-nums">
              <template v-if="r.actual !== null">
                <b>{{ formatNumber(r.actual) }}</b>
                <span v-if="r.gained !== null" class="text-muted-foreground"> ({{ signed(r.gained) }})</span>
              </template>
              <template v-else>—</template>
            </TableCell>
            <TableCell>
              <span v-if="r.status" class="rounded-md px-2 py-0.5 text-xs font-medium whitespace-nowrap" :class="STATUS[r.status].tone">
                {{ statusText(r) }}
              </span>
            </TableCell>
            <TableCell class="text-right tabular-nums">{{ dash(r.ghUniques) }}</TableCell>
            <TableCell class="text-right tabular-nums">{{ r.conversion === null ? '—' : formatPercent(r.conversion) }}</TableCell>
            <TableCell class="text-right tabular-nums">{{ dash(r.siteVisitors) }}</TableCell>
            <TableCell class="text-right tabular-nums">{{ dash(r.clicks) }}</TableCell>
            <TableCell class="max-w-36 truncate" :title="r.topSource ?? undefined">{{ r.topSource ?? '—' }}</TableCell>
            <TableCell class="text-right tabular-nums">{{ dash(r.npm) }}</TableCell>
            <TableCell class="min-w-56 pr-6 whitespace-normal">
              <GrowthEditCell kind="note" :value="r.note" :label="`${r.week} note`" @save="save(r, 'note', $event)" />
            </TableCell>
          </TableRow>
        </TableBody>
      </Table>
    </CardContent>
    <div class="text-muted-foreground flex flex-wrap items-center justify-between gap-3 border-t px-6 py-3 text-xs">
      <span>* Sum of daily unique visitors, as GitHub reports them; conversion = new stars ÷ that sum, over the days that have visitors.</span>
      <div class="flex flex-wrap items-center gap-4">
        <span
          v-for="s in sources"
          :key="s.source"
          class="flex items-center gap-1.5"
          :title="s.error ?? (s.lastOkAt ? `Last collected ${formatDateTime(s.lastOkAt)}` : undefined)"
        >
          <span
            class="size-2 rounded-full"
            :class="!s.connected ? 'bg-muted-foreground/40' : s.failed ? 'bg-red-500' : 'bg-emerald-500'"
          />
          {{ SOURCE_LABELS[s.source] }} ·
          <template v-if="!s.connected">not connected</template>
          <template v-else-if="s.failed">{{ s.error }}</template>
          <template v-else-if="s.lastOkAt">{{ formatClock(s.lastOkAt) }}</template>
          <template v-else>not collected yet</template>
        </span>
        <span v-if="page.nextRunAt">Next run {{ formatDateTime(page.nextRunAt) }}</span>
      </div>
    </div>
  </Card>
</template>
