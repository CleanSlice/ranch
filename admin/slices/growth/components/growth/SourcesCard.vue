<script setup lang="ts">
import type { GrowthPageDto } from '#api/data';
import { Card, CardContent, CardHeader, CardTitle } from '#theme/components/ui/card';
import { Tabs, TabsList, TabsTrigger } from '#theme/components/ui/tabs';
import { formatCalendarDay, formatNumber } from '#common/utils/format';
import { barPercent } from '#growth/utils/progress';

const props = defineProps<{ page: GrowthPageDto }>();
const store = useGrowthStore();
const tab = ref<'github' | 'site'>('github');

const rows = computed(() =>
  tab.value === 'github'
    ? props.page.githubReferrers.rows.map((r) => ({ name: r.name, value: r.uniques }))
    : props.page.siteSources.map((r) => ({ name: r.name, value: r.visitors })),
);
const peak = computed(() => Math.max(1, ...rows.value.map((r) => r.value)));
const caption = computed(() => {
  if (tab.value === 'site') return `Site sources · ${store.period === 'week' ? 'this week' : 'goal period'} · visitors`;
  const asOf = props.page.githubReferrers.asOf;
  return `GitHub referrers · last 14 days${asOf ? ` as of ${formatCalendarDay(asOf)}` : ''} · unique visitors`;
});
</script>

<template>
  <Card class="gap-3" data-growth-sources>
    <CardHeader class="flex flex-row items-center justify-between">
      <CardTitle class="text-base">Sources</CardTitle>
      <Tabs v-model="tab">
        <TabsList>
          <TabsTrigger value="github">GitHub</TabsTrigger>
          <TabsTrigger value="site">Site</TabsTrigger>
        </TabsList>
      </Tabs>
    </CardHeader>
    <CardContent class="flex flex-col gap-3 text-sm">
      <span class="text-muted-foreground text-xs">{{ caption }}</span>
      <p v-if="!rows.length" class="text-muted-foreground">Nothing collected yet.</p>
      <div v-for="row in rows" :key="row.name">
        <div class="flex justify-between gap-2">
          <span class="truncate">{{ row.name }}</span>
          <span class="tabular-nums">{{ formatNumber(row.value) }}</span>
        </div>
        <div class="bg-muted mt-1 h-1 rounded-full">
          <div class="bg-chart-3 h-full rounded-full" :style="{ width: `${barPercent(row.value, peak)}%` }" />
        </div>
      </div>
    </CardContent>
  </Card>
</template>
