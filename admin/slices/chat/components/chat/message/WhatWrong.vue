<script setup lang="ts">
// "What was wrong?" after a thumbs-down (RANCH-110). Optional: the rating is
// saved already. Twin of the user console's.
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
    <Label :for="id" class="text-xs">What was wrong? (optional)</Label>
    <Textarea
      :id="id"
      v-model="text"
      :rows="2"
      maxlength="1000"
      :aria-describedby="`${id}-hint`"
    />
    <p :id="`${id}-hint`" class="text-[11px] text-muted-foreground">Everybody who may read this conversation sees it.</p>
    <p v-if="failed" class="text-xs text-destructive" role="alert">Couldn’t save it. Try again.</p>
    <div class="flex gap-2">
      <Button type="submit" size="sm" :disabled="saving || !text.trim()">Send</Button>
      <Button type="button" size="sm" variant="ghost" @click="emit('close')">Skip</Button>
    </div>
  </form>
</template>
