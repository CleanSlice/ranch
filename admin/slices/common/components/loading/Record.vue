<script setup lang="ts">
/**
 * The placeholder of one record's page (RANCH-40): its heading, with an
 * avatar where the record has one and buttons where it has those, and the
 * cards under it.
 */
withDefaults(defineProps<{ avatar?: boolean; actions?: boolean; cards?: number }>(), {
  avatar: false,
  actions: true,
  cards: 1,
});
</script>

<template>
  <div role="status" aria-busy="true" data-load-state="loading" class="flex flex-col gap-6">
    <span class="sr-only">Loading</span>
    <div class="flex items-start justify-between gap-4" aria-hidden="true">
      <div class="flex min-w-0 items-center gap-4">
        <Skeleton v-if="avatar" class="size-14 flex-none rounded-full" />
        <div class="flex min-w-0 flex-col gap-2">
          <Skeleton class="h-8 w-56 max-w-full" />
          <Skeleton class="h-4 w-40" />
        </div>
      </div>
      <div v-if="actions" class="flex flex-none gap-2">
        <Skeleton class="h-9 w-16" />
        <Skeleton class="h-9 w-20" />
      </div>
    </div>
    <Card v-for="card in cards" :key="card" aria-hidden="true">
      <CardContent class="grid gap-4 sm:grid-cols-2">
        <div v-for="line in 4" :key="line" class="grid gap-2">
          <Skeleton class="h-3 w-20" />
          <Skeleton class="h-4 w-40 max-w-full" />
        </div>
      </CardContent>
    </Card>
  </div>
</template>
