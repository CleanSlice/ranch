<script setup lang="ts">
/**
 * GitHub, last 14 days (RANCH-89): unique visitors and new stars on one day
 * axis, each with its own scale, because they differ by ten times. Days are
 * UTC days, as GitHub reports traffic.
 */
import type { GrowthPageDto } from '#api/data';
import { Card, CardContent, CardHeader, CardTitle } from '#theme/components/ui/card';
import { formatCalendarDay, formatNumber } from '#common/utils/format';

const props = defineProps<{ page: GrowthPageDto }>();

const days = computed(() => props.page.days);
const lastDay = computed(() => days.value.at(-1)?.date ?? '');
// The current week: days on or after the Monday of the last (today's) UTC day.
const weekStart = computed(() => {
  if (!lastDay.value) return '';
  const d = new Date(`${lastDay.value}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return d.toISOString().slice(0, 10);
});
const peak = (key: 'uniques' | 'stars') => Math.max(0, ...days.value.map((d) => d[key] ?? 0));
const rows = computed(() => [
  { key: 'uniques' as const, title: 'Unique visitors', peak: peak('uniques'), color: 'bg-chart-3', faint: 'bg-chart-3/40' },
  { key: 'stars' as const, title: 'New stars', peak: peak('stars'), color: 'bg-chart-1', faint: 'bg-chart-1/40' },
]);
const range = computed(() =>
  days.value.length ? `${formatCalendarDay(days.value[0].date)} – ${formatCalendarDay(lastDay.value)}` : '',
);
const hasTraffic = computed(() => days.value.some((d) => d.uniques !== null));
</script>

<template>
  <Card class="gap-2" data-growth-days>
    <CardHeader class="flex flex-row flex-wrap items-center justify-between gap-2">
      <CardTitle class="text-base">GitHub, last 14 days</CardTitle>
      <span class="text-muted-foreground text-xs">{{ range }} · days in UTC · this week shaded</span>
    </CardHeader>
    <CardContent class="flex flex-col gap-4">
      <div v-for="row in rows" :key="row.key">
        <div class="text-muted-foreground mb-1 flex items-center gap-1.5 text-xs">
          <span class="size-2 rounded-sm" :class="row.color" />
          {{ row.title }} · peak {{ formatNumber(row.peak) }}
        </div>
        <p v-if="row.key === 'uniques' && !hasTraffic" class="text-muted-foreground py-6 text-sm">
          Not connected: GitHub shows traffic to a token with push access.
        </p>
        <div v-else class="grid h-24 grid-cols-[repeat(14,minmax(0,1fr))] items-end gap-1">
          <div
            v-for="d in days"
            :key="d.date"
            class="flex h-full items-end rounded-sm"
            :class="d.date >= weekStart ? 'bg-muted/70' : ''"
            tabindex="0"
            role="img"
            :aria-label="`${formatCalendarDay(d.date)}: ${d[row.key] === null ? 'not collected' : formatNumber(d[row.key])} ${row.title.toLowerCase()}${d.date === lastDay ? ', so far today' : ''}`"
            :title="`${formatCalendarDay(d.date)} · ${d[row.key] === null ? '—' : formatNumber(d[row.key])}`"
          >
            <div
              class="w-full rounded-sm"
              :class="d.date >= weekStart ? row.color : row.faint"
              :style="{ height: `${row.peak ? Math.max(2, ((d[row.key] ?? 0) / row.peak) * 100) : 2}%` }"
            />
          </div>
        </div>
      </div>
      <div class="text-muted-foreground grid grid-cols-[repeat(14,minmax(0,1fr))] gap-1 text-center text-[11px]">
        <span v-for="d in days" :key="d.date" :class="{ 'text-foreground font-semibold': d.date === lastDay }">
          {{ Number(d.date.slice(8)) }}
        </span>
      </div>
      <p class="text-muted-foreground text-xs">
        Two charts on one day axis: stars and visitors differ by ten times, so they don't share a scale.
      </p>
    </CardContent>
  </Card>
</template>
