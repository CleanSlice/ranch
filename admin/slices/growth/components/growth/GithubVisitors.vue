<script setup lang="ts">
import type { GrowthPageDto } from '#api/data';
import { Card, CardContent } from '#theme/components/ui/card';
import { formatCalendarDay, formatNumber, formatPercent } from '#common/utils/format';

const props = defineProps<{ page: GrowthPageDto }>();
const store = useGrowthStore();
const gh = computed(() => props.page.github);
const title = computed(() =>
  store.period === 'week'
    ? 'GitHub visitors · this week'
    : `GitHub visitors · since ${formatCalendarDay(props.page.goal?.startDate)}`,
);
const covered = computed(() => {
  const since = formatCalendarDay(gh.value?.since);
  const through = formatCalendarDay(gh.value?.through);
  return since === through ? since : `${since} – ${through}`;
});
const connected = computed(
  () => props.page.sources.find((s) => s.source === 'github_traffic')?.connected ?? false,
);
const lastWeek = computed(() => {
  const label = props.page.thisWeek?.week;
  const n = label ? Number(label.slice(1)) - 1 : 0;
  return n > 0 ? `W${n}` : 'Last week';
});
</script>

<template>
  <Card class="gap-0 py-5" data-growth-github-visitors>
    <CardContent class="flex flex-col gap-2">
      <span class="text-muted-foreground text-sm">{{ title }}</span>
      <template v-if="gh && gh.uniques !== null">
        <span class="text-3xl font-semibold tabular-nums">{{ formatNumber(gh.uniques) }}</span>
        <span class="text-sm">
          <template v-if="gh.conversion !== null">{{ formatPercent(gh.conversion) }} became stars</template>
          <template v-if="gh.lastWeekConversion !== null"> · {{ lastWeek }} {{ formatPercent(gh.lastWeekConversion) }}</template>
        </span>
        <span class="text-muted-foreground text-xs">Sum of daily uniques, {{ covered }}: GitHub keeps 14 days and publishes a day late</span>
      </template>
      <span v-else-if="connected" class="text-muted-foreground text-sm">
        No figure for this period yet: GitHub publishes a day late.
      </span>
      <span v-else class="text-muted-foreground text-sm">
        Not connected. GitHub shows traffic to a token with push access; set it in Settings → Growth.
      </span>
    </CardContent>
  </Card>
</template>
