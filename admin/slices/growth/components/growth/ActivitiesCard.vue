<script setup lang="ts">
import { IconDots } from '@tabler/icons-vue';
import { toast } from 'vue-sonner';
import type { GrowthActivityViewDto, GrowthPageDto } from '#api/data';
import { Badge } from '#theme/components/ui/badge';
import { Button } from '#theme/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '#theme/components/ui/card';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '#theme/components/ui/dropdown-menu';
import { formatCalendarDay } from '#common/utils/format';
import { CHANNEL_LABELS } from '#growth/utils/channels';

defineProps<{ page: GrowthPageDto }>();
const store = useGrowthStore();
const confirmStore = useConfirmStore();

const sheetOpen = ref(false);
const editing = ref<GrowthActivityViewDto | null>(null);

function openLog(activity: GrowthActivityViewDto | null = null) {
  editing.value = activity;
  sheetOpen.value = true;
}

async function remove(activity: GrowthActivityViewDto) {
  const ok = await confirmStore.ask({
    title: 'Remove this activity?',
    description: `${formatCalendarDay(activity.date)} · ${CHANNEL_LABELS[activity.channel]}. It leaves the chart and the list.`,
    confirmLabel: 'Remove',
    variant: 'destructive',
  });
  if (!ok) return;
  try {
    await store.removeActivity(activity.id);
  } catch (e) {
    toast.error((e as Error).message);
  }
}
</script>

<template>
  <Card class="gap-3" data-growth-activities>
    <CardHeader class="flex flex-row items-start justify-between gap-2">
      <div>
        <CardTitle class="text-base">Activities</CardTitle>
        <CardDescription class="text-xs">Marked on the stars chart and in the week's row</CardDescription>
      </div>
      <Button variant="outline" size="sm" @click="openLog()">+ Log activity</Button>
    </CardHeader>
    <CardContent class="text-sm">
      <p v-if="!page.activities.length" class="text-muted-foreground">Nothing logged yet.</p>
      <ul class="divide-y">
        <li v-for="a in page.activities" :key="a.id" class="flex gap-3 py-2.5">
          <span class="text-muted-foreground w-14 shrink-0">{{ formatCalendarDay(a.date) }}</span>
          <div class="min-w-0 flex-1">
            <div class="flex items-center gap-2">
              <Badge variant="secondary" class="bg-violet-50 text-violet-700 dark:bg-violet-950 dark:text-violet-300">
                {{ CHANNEL_LABELS[a.channel] }}
              </Badge>
              <span v-if="a.planned" class="text-muted-foreground text-xs">planned</span>
            </div>
            <a v-if="a.link" :href="a.link" target="_blank" rel="noopener noreferrer" class="mt-0.5 block break-words hover:underline">
              {{ a.note || a.link }}
            </a>
            <p v-else class="mt-0.5 break-words">{{ a.note }}</p>
          </div>
          <DropdownMenu>
            <DropdownMenuTrigger as-child>
              <Button variant="ghost" size="icon" class="size-7" :aria-label="`Actions for ${formatCalendarDay(a.date)}`">
                <IconDots class="size-4" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem @click="openLog(a)">Edit</DropdownMenuItem>
              <DropdownMenuItem class="text-destructive" @click="remove(a)">Remove</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </li>
      </ul>
    </CardContent>
    <GrowthActivitySheet v-model:open="sheetOpen" :activity="editing" :today="page.goal?.today ?? ''" />
  </Card>
</template>
