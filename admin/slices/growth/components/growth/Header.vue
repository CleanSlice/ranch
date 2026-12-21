<script setup lang="ts">
import { IconDownload, IconPencil, IconRefresh } from '@tabler/icons-vue';
import { toast } from 'vue-sonner';
import type { GrowthPageDto } from '#api/data';
import { Button } from '#theme/components/ui/button';
import { Tabs, TabsList, TabsTrigger } from '#theme/components/ui/tabs';
import { formatCalendarDay } from '#common/utils/format';
import type { GrowthPeriod } from '#growth/stores/growth';

const props = defineProps<{ page: GrowthPageDto | null; period: GrowthPeriod }>();
const emit = defineEmits<{ period: [GrowthPeriod]; editGoal: [] }>();

const store = useGrowthStore();
const exporting = ref(false);

const line = computed(() => {
  const parts = [props.page?.header.repo, props.page?.header.siteHost, props.page?.goal?.timeZone];
  return parts.filter(Boolean).join(' · ');
});

const goalLabel = computed(() => {
  const goal = props.page?.goal;
  return goal ? `Plan · ${formatCalendarDay(goal.startDate)} – ${formatCalendarDay(goal.endDate)}` : 'Plan';
});

async function onRefresh() {
  try {
    await store.refresh();
  } catch (e) {
    toast.error((e as Error).message);
  }
}

async function onExport() {
  exporting.value = true;
  try {
    await store.exportCsv();
  } catch (e) {
    toast.error((e as Error).message);
  } finally {
    exporting.value = false;
  }
}
</script>

<template>
  <header class="flex flex-wrap items-start justify-between gap-3">
    <div class="min-w-0">
      <h1 class="text-xl font-semibold">Growth</h1>
      <p v-if="line" class="text-muted-foreground truncate text-sm">{{ line }}</p>
    </div>

    <div v-if="page?.goal" class="flex flex-wrap items-center gap-2">
      <Tabs :model-value="period" @update:model-value="emit('period', $event as GrowthPeriod)">
        <TabsList>
          <TabsTrigger value="week">This week</TabsTrigger>
          <TabsTrigger value="goal">{{ goalLabel }}</TabsTrigger>
        </TabsList>
      </Tabs>
      <Button variant="outline" size="sm" aria-label="Edit the goal" @click="emit('editGoal')">
        <IconPencil class="size-4" />
      </Button>
      <Button variant="outline" size="sm" :disabled="exporting" @click="onExport">
        <IconDownload class="size-4" />
        Export CSV
      </Button>
      <Button size="sm" :disabled="page.collecting" @click="onRefresh">
        <IconRefresh class="size-4" :class="{ 'animate-spin': page.collecting }" />
        {{ page.collecting ? 'Collecting…' : 'Refresh now' }}
      </Button>
    </div>
  </header>
</template>
