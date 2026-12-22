<script setup lang="ts">
/**
 * Taking a template away from users while users own agents built from it
 * (RANCH-61, specs/047 Story 3). The API saved nothing and named the agents;
 * here the person decides: change it and keep the agents, or change it and
 * deny each agent to its owner. Denying is asked once more, with the count.
 */
import {
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogOverlay,
  AlertDialogPortal,
  AlertDialogRoot,
  AlertDialogTitle,
} from 'reka-ui';
import type { ITemplateUserAgent } from '#template/domain';

const props = defineProps<{
  open: boolean;
  agents: ITemplateUserAgent[];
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

async function onDeny() {
  const n = props.agents.length;
  const ok = await confirmStore.ask({
    title: one.value ? 'Deny this agent' : 'Deny these agents',
    description: `${n} agent${n === 1 ? '' : 's'} will no longer be reachable by ${n === 1 ? 'its owner' : 'their owners'}. They are not deleted, and you can allow them again in each user's agent access.`,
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
        data-template-audience-warning
      >
        <div class="flex flex-col gap-2 text-left">
          <AlertDialogTitle class="text-foreground text-lg font-semibold">
            Users have agents built from this template
          </AlertDialogTitle>
          <AlertDialogDescription class="text-muted-foreground text-sm">
            They keep running and stay theirs unless you deny them.
          </AlertDialogDescription>
        </div>

        <ul class="flex flex-col divide-y rounded-md border text-sm">
          <li v-for="agent in agents" :key="agent.id" class="flex items-center justify-between gap-3 px-3 py-2">
            <span class="truncate font-medium">{{ agent.name }}</span>
            <span class="truncate text-xs text-muted-foreground">{{ agent.ownerName ?? agent.ownerId }}</span>
          </li>
        </ul>

        <div class="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button variant="outline" :disabled="busy" @click="emit('cancel')">Cancel</Button>
          <Button variant="outline" :disabled="busy" data-audience-keep @click="emit('keep')">
            Change, keep the agents
          </Button>
          <Button variant="destructive" :disabled="busy" data-audience-deny @click="onDeny">
            {{ one ? 'Deny this agent' : 'Deny these agents' }}
          </Button>
        </div>
      </AlertDialogContent>
    </AlertDialogPortal>
  </AlertDialogRoot>
</template>
