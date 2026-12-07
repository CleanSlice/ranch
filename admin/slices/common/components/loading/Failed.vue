<script setup lang="ts">
/**
 * What a part of a page says when it could not be loaded (RANCH-40).
 *
 * A request that failed with nothing to show is not an empty list and not a
 * record that does not exist: it is said as what it is, with a way to ask
 * again. `quiet` is the other case: the content is on screen and only the
 * refresh behind it failed, so one line next to it says it may be out of date.
 */
withDefaults(
  defineProps<{
    /** What did not arrive, as the page calls it: "Users", "This template". */
    what?: string;
    quiet?: boolean;
    /** A retry is on its way. */
    busy?: boolean;
  }>(),
  { what: 'This page', quiet: false, busy: false },
);
defineEmits<{ retry: [] }>();
</script>

<template>
  <p
    v-if="quiet"
    role="status"
    class="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground"
    data-refresh-failed
  >
    Could not refresh. What is shown may be out of date.
    <button
      type="button"
      class="font-medium underline underline-offset-2 hover:text-foreground disabled:opacity-60"
      :disabled="busy"
      @click="$emit('retry')"
    >
      Try again
    </button>
  </p>

  <div
    v-else
    role="alert"
    class="rounded-lg border border-dashed p-10 text-center"
    data-load-state="failed"
  >
    <h2 class="text-base font-semibold">{{ what }} could not be loaded</h2>
    <p class="mx-auto mt-1 max-w-sm text-sm text-muted-foreground">
      The answer did not arrive. Nothing was changed.
    </p>
    <Button class="mt-5" variant="outline" :disabled="busy" @click="$emit('retry')">
      Try again
    </Button>
  </div>
</template>
