<script setup lang="ts">
/**
 * Taking templates away from a User who owns agents built from them
 * (RANCH-62, specs/048 Story 2, contracts/ui.md). The API saved nothing and
 * named the agents; here the person decides: save and keep the agents, or
 * save and deny them to the account. Denying is asked once more.
 */
import {
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogOverlay,
  AlertDialogPortal,
  AlertDialogRoot,
  AlertDialogTitle,
} from 'reka-ui';
import type { ITemplateRemovalAgent } from '#templateAccess/domain';

const props = defineProps<{
  open: boolean;
  agents: ITemplateRemovalAgent[];
  /** The account's first name, as the page shows it. */
  firstName: string;
  busy: boolean;
}>();
const emit = defineEmits<{ cancel: []; keep: []; deny: [] }>();

const confirmStore = useConfirmStore();

const isOpen = computed({
  get: () => props.open,
  set: (v: boolean) => {
    if (!v) emit('cancel');
  },
});

const one = computed(() => props.agents.length === 1);
const names = computed(() => props.agents.map((a) => `«${a.name}»`).join(', '));

async function onDeny() {
  const n = props.agents.length;
  const ok = await confirmStore.ask({
    title: one.value ? 'Deny this agent' : 'Deny these agents',
    description: `${props.firstName} will no longer reach ${n === 1 ? 'this agent' : `these ${n} agents`}. They are not deleted, and you can allow them again in Agent access.`,
    confirmLabel: one.value ? 'Deny agent' : `Deny ${n} agents`,
  });
  if (ok) emit('deny');
}
</script>

<template>
  <AlertDialogRoot v-model:open="isOpen">
    <AlertDialogPortal>
      <AlertDialogOverlay
        class="data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 fixed inset-0 z-50 bg-black/80 motion-reduce:animate-none"
      />
      <AlertDialogContent
        class="bg-background data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 data-[state=closed]:zoom-out-95 data-[state=open]:zoom-in-95 fixed top-1/2 left-1/2 z-50 grid max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-lg -translate-x-1/2 -translate-y-1/2 gap-4 overflow-y-auto rounded-lg border p-6 shadow-lg duration-200 motion-reduce:animate-none"
        data-template-access-warning
      >
        <div class="flex flex-col gap-2 text-left">
          <AlertDialogTitle class="text-foreground text-lg font-semibold">
            {{ firstName }} has agents built from this template
          </AlertDialogTitle>
          <AlertDialogDescription class="text-muted-foreground text-sm">
            {{ names }} — they keep running and stay theirs unless you deny them.
          </AlertDialogDescription>
        </div>

        <div class="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button variant="outline" :disabled="busy" @click="emit('cancel')">Cancel</Button>
          <Button variant="outline" :disabled="busy" data-template-access-keep @click="emit('keep')">
            Save, keep the agents
          </Button>
          <Button variant="destructive" :disabled="busy" data-template-access-deny @click="onDeny">
            {{ one ? 'Deny this agent' : 'Deny these agents' }}
          </Button>
        </div>
      </AlertDialogContent>
    </AlertDialogPortal>
  </AlertDialogRoot>
</template>
