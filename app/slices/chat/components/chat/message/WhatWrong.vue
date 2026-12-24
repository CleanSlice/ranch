<script setup lang="ts">
// "What was wrong?" after a thumbs-down (RANCH-110). Optional: the rating is
// saved already. Twin of the admin console's.
const props = defineProps<{
  /** Rejects when it was not saved: the text then stays in the field. */
  save: (text: string) => Promise<void>;
}>();
const emit = defineEmits<{ close: [] }>();

const id = useId();
const text = ref('');
const saving = ref(false);
const failed = ref(false);

async function onSubmit() {
  const comment = text.value.trim();
  if (!comment || saving.value) return;
  saving.value = true;
  failed.value = false;
  try {
    await props.save(comment);
    emit('close');
  } catch {
    failed.value = true;
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <form
    class="flex w-80 max-w-full flex-col gap-2 rounded-xl border bg-background p-3"
    data-what-wrong
    @submit.prevent="onSubmit"
  >
    <label :for="id" class="text-xs font-medium">{{ $t('message.what_wrong') }}</label>
    <textarea
      :id="id"
      v-model="text"
      :rows="2"
      maxlength="1000"
      class="w-full resize-y rounded-md border bg-transparent px-2.5 py-1.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/40"
      :aria-describedby="`${id}-hint`"
    />
    <p :id="`${id}-hint`" class="text-[11px] text-muted-foreground">{{ $t('message.what_wrong_hint') }}</p>
    <p v-if="failed" class="text-xs text-destructive" role="alert">{{ $t('message.comment_failed') }}</p>
    <div class="flex gap-2">
      <button
        type="submit"
        class="rounded-md bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground transition hover:bg-primary/90 disabled:opacity-50"
        :disabled="saving || !text.trim()"
      >
        {{ $t('message.comment_send') }}
      </button>
      <button
        type="button"
        class="rounded-md px-3 py-1.5 text-xs font-medium text-muted-foreground transition hover:bg-muted hover:text-foreground"
        @click="emit('close')"
      >
        {{ $t('message.comment_skip') }}
      </button>
    </div>
  </form>
</template>
