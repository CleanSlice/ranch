<script setup lang="ts">
/**
 * The placeholder of a list drawn as rows in one card (RANCH-40): a tile, a
 * name with a line under it, something at the right. The chats list is one.
 * `heading` adds the strip a group of rows starts with (a day, there).
 */
withDefaults(defineProps<{ rows?: number; heading?: boolean }>(), {
  rows: 6,
  heading: false,
});
</script>

<template>
  <div role="status" aria-busy="true" data-load-state="loading">
    <span class="sr-only">Loading</span>
    <Card class="gap-0 overflow-hidden py-0" aria-hidden="true">
      <div
        v-if="heading"
        class="flex items-center justify-between gap-3 border-b bg-muted/40 px-5 py-1.5"
      >
        <Skeleton class="h-4 w-32" />
        <Skeleton class="h-4 w-14" />
      </div>
      <div
        v-for="row in rows"
        :key="row"
        class="flex items-start gap-3.5 border-b px-5 py-3.5 last:border-b-0"
      >
        <Skeleton class="size-10 flex-none rounded-xl" />
        <div class="flex min-w-0 flex-1 flex-col gap-2 py-0.5">
          <div class="flex items-center gap-2">
            <Skeleton class="h-4 w-28" />
            <Skeleton class="h-5 w-20 rounded-full" />
          </div>
          <Skeleton class="h-4 w-3/5 max-w-md" />
        </div>
        <div class="flex flex-none items-center gap-3 pt-0.5">
          <Skeleton class="h-6 w-10 rounded-full" />
          <Skeleton class="h-4 w-11" />
        </div>
      </div>
    </Card>
  </div>
</template>
