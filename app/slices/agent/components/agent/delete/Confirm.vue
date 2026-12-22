<script setup lang="ts">
import {
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogOverlay,
  AlertDialogPortal,
  AlertDialogRoot,
  AlertDialogTitle,
} from 'reka-ui';
import type { IAgentData } from '#agent/domain';

/**
 * Deleting an agent (RANCH-69), asked once: from its menu on the orbit or
 * from its sheet. Open while `agent` is set. The agent's pod stops and its
 * row goes; its files stay in storage (the API's `wipeS3` is false), and for
 * a User the place in their quota is free again, so the offer is asked anew.
 *
 * What the server says on a refusal is shown as received; the dialog stays
 * open so the person can read it and cancel.
 */
const props = defineProps<{ agent: IAgentData | null }>();
const emit = defineEmits<{ close: []; deleted: [id: string] }>();

const agentStore = useAgentStore();
const offerStore = useAgentOfferStore();

const busy = ref(false);
const failed = ref<string | null>(null);

watch(
  () => props.agent?.id,
  () => {
    busy.value = false;
    failed.value = null;
  },
);

function onOpenChange(open: boolean) {
  if (!open && !busy.value) emit('close');
}

async function confirm(event: Event) {
  // The action would close the dialog on its own; it closes when the
  // server has answered, and stays open on a refusal.
  event.preventDefault();
  const agent = props.agent;
  if (!agent || busy.value) return;
  busy.value = true;
  failed.value = null;
  try {
    await agentStore.remove(agent.id);
    void offerStore.refresh();
    emit('deleted', agent.id);
  } catch (err) {
    failed.value = (err as Error).message || '';
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <AlertDialogRoot :open="!!agent" @update:open="onOpenChange">
    <AlertDialogPortal>
      <AlertDialogOverlay class="fixed inset-0 z-50 bg-black/60" />
      <AlertDialogContent
        class="fixed left-1/2 top-1/2 z-50 w-[calc(100%-32px)] max-w-md -translate-x-1/2 -translate-y-1/2 rounded-2xl border bg-card p-5 text-card-foreground shadow-xl"
        data-agent-delete
      >
        <AlertDialogTitle class="text-base font-semibold">
          {{ $t('item.delete_title', { name: agent?.name ?? '' }) }}
        </AlertDialogTitle>
        <AlertDialogDescription class="mt-2 text-sm text-muted-foreground">
          {{ $t('item.delete_body') }}
        </AlertDialogDescription>
        <p
          v-if="failed !== null"
          class="mt-3 text-sm text-destructive"
          role="alert"
          data-agent-delete-error
        >
          {{ failed || $t('item.delete_failed') }}
        </p>
        <div class="mt-5 flex justify-end gap-2">
          <AlertDialogCancel
            class="rounded-full px-4 py-2 text-sm font-medium text-muted-foreground transition hover:text-foreground disabled:opacity-50"
            :disabled="busy"
          >
            {{ $t('item.delete_cancel') }}
          </AlertDialogCancel>
          <AlertDialogAction
            class="inline-flex items-center gap-1.5 rounded-full bg-destructive px-4 py-2 text-sm font-semibold text-white transition hover:opacity-90 disabled:opacity-60"
            :disabled="busy"
            data-agent-delete-confirm
            @click="confirm"
          >
            <Icon :name="busy ? 'loader-2' : 'trash-2'" :size="14" :class="busy ? 'animate-spin' : undefined" />
            {{ $t(busy ? 'item.deleting' : 'item.delete') }}
          </AlertDialogAction>
        </div>
      </AlertDialogContent>
    </AlertDialogPortal>
  </AlertDialogRoot>
</template>
