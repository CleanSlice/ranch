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
      <AlertDialogOverlay class="fixed inset-0 z-50 bg-[rgba(9,6,12,0.7)]" />
      <AlertDialogContent
        class="fixed left-1/2 top-1/2 z-50 w-[calc(100%-32px)] max-w-[420px] -translate-x-1/2 -translate-y-1/2 rounded-[18px] border border-white/12 bg-[#251c2c] p-[22px] text-foreground shadow-xl"
        data-agent-delete
      >
        <AlertDialogTitle class="text-lg font-semibold">
          {{ $t('item.delete_title', { name: agent?.name ?? '' }) }}
        </AlertDialogTitle>
        <AlertDialogDescription class="mt-2 text-sm text-[#cfc5d3]">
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
        <div class="mt-[18px] flex justify-end gap-2">
          <AlertDialogCancel
            class="h-10 rounded-[11px] px-3.5 text-sm transition hover:bg-white/[0.07] disabled:opacity-50"
            :disabled="busy"
          >
            {{ $t('item.delete_cancel') }}
          </AlertDialogCancel>
          <AlertDialogAction
            class="inline-flex h-10 items-center gap-1.5 rounded-[11px] bg-[#e8685c] px-4 text-sm font-semibold text-[#1b0b0a] transition hover:opacity-90 disabled:opacity-60"
            :disabled="busy"
            data-agent-delete-confirm
            @click="confirm"
          >
            <Icon v-if="busy" name="loader-2" :size="14" class="animate-spin" />
            {{ $t(busy ? 'item.deleting' : 'item.delete') }}
          </AlertDialogAction>
        </div>
      </AlertDialogContent>
    </AlertDialogPortal>
  </AlertDialogRoot>
</template>
