<script setup lang="ts">
/**
 * The placeholder of a form that is on its way (RANCH-40): a title, a card of
 * labelled fields and the buttons under it. `title: false` for a page that
 * already shows its own heading above the form.
 */
withDefaults(defineProps<{ fields?: number; title?: boolean }>(), {
  fields: 4,
  title: true,
});
</script>

<template>
  <div role="status" aria-busy="true" data-load-state="loading" class="flex flex-col gap-6">
    <span class="sr-only">Loading</span>
    <div v-if="title" class="flex flex-col gap-2" aria-hidden="true">
      <Skeleton class="h-8 w-56" />
      <Skeleton class="h-4 w-72 max-w-full" />
    </div>
    <Card aria-hidden="true">
      <CardContent class="grid max-w-xl gap-4">
        <div v-for="field in fields" :key="field" class="grid gap-2">
          <Skeleton class="h-4 w-28" />
          <Skeleton class="h-9 w-full" />
        </div>
      </CardContent>
    </Card>
    <div class="flex items-center gap-3" aria-hidden="true">
      <Skeleton class="h-9 w-32" />
      <Skeleton class="h-9 w-20" />
    </div>
  </div>
</template>
