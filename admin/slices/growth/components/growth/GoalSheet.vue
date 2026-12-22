<script setup lang="ts">
import type { GrowthGoalViewDto } from '#api/data';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '#theme/components/ui/sheet';

defineProps<{ goal: GrowthGoalViewDto | null }>();
const open = defineModel<boolean>('open', { default: false });
</script>

<template>
  <Sheet v-model:open="open">
    <SheetContent side="right" class="w-full overflow-y-auto sm:max-w-md">
      <SheetHeader>
        <SheetTitle>Edit the goal</SheetTitle>
        <SheetDescription>Plans stay on their weeks; a week outside the new dates is no longer shown.</SheetDescription>
      </SheetHeader>
      <GrowthGoalForm v-if="open" :key="goal?.startDate ?? 'new'" :goal="goal" bare class="px-4" @saved="open = false" />
    </SheetContent>
  </Sheet>
</template>
