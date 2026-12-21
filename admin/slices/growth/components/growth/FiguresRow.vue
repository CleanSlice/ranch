<script setup lang="ts">
import type { GrowthPageDto } from '#api/data';
import { Card, CardContent } from '#theme/components/ui/card';
import { formatNumber, formatPercent } from '#common/utils/format';

const props = defineProps<{ page: GrowthPageDto }>();

const cards = computed(() => {
  const f = props.page.figures;
  if (!f) return [];
  const visitors = f.siteVisitors.value;
  const clicks = f.githubClicks.value;
  const last = (v: number | null) => (v === null ? null : `Last week ${formatNumber(v)}`);
  return [
    { key: 'visitors', title: 'Site visitors', value: visitors, aside: last(f.siteVisitors.lastWeek) },
    {
      key: 'clicks',
      title: 'Site → GitHub clicks',
      value: clicks,
      aside: clicks !== null && visitors ? `${formatPercent(clicks / visitors)} of visitors` : null,
    },
    { key: 'npm', title: 'npm downloads', value: f.npmDownloads.value, aside: last(f.npmDownloads.lastWeek) },
    {
      key: 'install',
      title: 'Install prompt copied',
      value: f.installCopied.value,
      aside: f.demoQuestions.value === null ? null : `${formatNumber(f.demoQuestions.value)} demo questions`,
    },
  ];
});
</script>

<template>
  <div class="grid grid-cols-2 gap-4 lg:grid-cols-4" data-growth-figures>
    <Card v-for="card in cards" :key="card.key" class="gap-0 py-4">
      <CardContent class="flex flex-wrap items-end justify-between gap-x-3 gap-y-1">
        <div class="flex flex-col gap-1">
          <span class="text-muted-foreground text-sm">{{ card.title }}</span>
          <span v-if="card.value !== null" class="text-2xl font-semibold tabular-nums">{{ formatNumber(card.value) }}</span>
          <span v-else class="text-muted-foreground text-sm">Not connected</span>
        </div>
        <span v-if="card.value !== null && card.aside" class="text-muted-foreground text-xs">{{ card.aside }}</span>
      </CardContent>
    </Card>
  </div>
</template>
