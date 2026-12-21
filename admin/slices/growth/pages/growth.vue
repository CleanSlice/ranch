<script setup lang="ts">
/**
 * Growth (RANCH-89, spec 051): the GitHub stars goal and its weekly plan,
 * what the site, GitHub and npm collected, and what was done to grow. One
 * answer from the API, held in the growth store; every card renders from it.
 */
import { toast } from 'vue-sonner';
import { Skeleton } from '#theme/components/ui/skeleton';
import type { GrowthPeriod } from '#growth/stores/growth';

useHead({ title: 'Growth' });

const store = useGrowthStore();
const { page } = storeToRefs(store);
const editingGoal = ref(false);

// Loading state only; the page renders from the store (docs/state.md).
const { pending, error } = useAsyncData('growth-page', () => store.load(), { server: false });

onBeforeUnmount(() => store.stopPolling());

async function setPeriod(period: GrowthPeriod) {
  try {
    await store.load(period);
  } catch (e) {
    toast.error((e as Error).message);
  }
}
</script>

<template>
  <div class="flex min-w-0 flex-col gap-4 p-4 md:p-6" data-growth-page>
    <GrowthHeader
      :page="page"
      :period="store.period"
      @period="setPeriod"
      @edit-goal="editingGoal = true"
    />

    <p v-if="error" class="text-destructive text-sm">{{ error.message }}</p>

    <div v-else-if="pending && !page" class="grid gap-4 lg:grid-cols-3">
      <Skeleton class="h-40 lg:col-span-2" />
      <Skeleton class="h-40" />
    </div>

    <GrowthGoalForm v-else-if="page && !page.goal" class="max-w-xl" />

    <template v-else-if="page && page.goal">
      <div class="grid gap-4 lg:grid-cols-[minmax(0,1.9fr)_minmax(0,1fr)_minmax(0,1fr)]">
        <GrowthGoalProgress :page="page" />
        <GrowthThisWeek :page="page" />
        <GrowthGithubWeek :page="page" />
      </div>

      <GrowthFiguresRow :page="page" />

      <div class="grid gap-4 xl:grid-cols-2">
        <GrowthStarsChart :page="page" />
        <GrowthDaysChart :page="page" />
      </div>

      <div class="grid gap-4 lg:grid-cols-3">
        <GrowthFunnelCard :page="page" />
        <GrowthSourcesCard :page="page" />
        <GrowthActivitiesCard :page="page" />
      </div>

      <GrowthTrackerTable :page="page" />
    </template>

    <GrowthGoalSheet v-model:open="editingGoal" :goal="page?.goal ?? null" />
  </div>
</template>
