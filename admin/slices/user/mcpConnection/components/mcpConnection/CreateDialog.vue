<script setup lang="ts">
import {
  DialogContent,
  DialogDescription,
  DialogOverlay,
  DialogPortal,
  DialogRoot,
  DialogTitle,
} from 'reka-ui';
import { Button } from '#theme/components/ui/button';
import { Input } from '#theme/components/ui/input';
import { Label } from '#theme/components/ui/label';
import {
  MCP_CONNECTION_DEFAULT_DAYS,
  MCP_CONNECTION_LABEL_MAX,
  MCP_CONNECTION_TERMS_DAYS,
  type ICreatedMcpConnection,
  type McpConnectionTermDays,
} from '#mcpConnection/domain';
import { MCP_CLIENTS, type McpClientId } from '#mcpConnection/utils/clientSteps';

/**
 * "Connect a client" (RANCH-121): a label, how long the connection lasts and
 * which client the steps are for. Nothing is created before "Create key",
 * and a dialog that is cancelled leaves no row. A create that fails keeps
 * the dialog open with the reason, in the API's words when it sent any.
 */
const props = defineProps<{ open: boolean }>();

const emit = defineEmits<{
  (event: 'update:open', value: boolean): void;
  (event: 'created', created: ICreatedMcpConnection, client: McpClientId): void;
}>();

const store = useMcpConnectionStore();

/** What each client is, for somebody who knows only one of the two names. */
const CLIENT_KINDS: Record<McpClientId, string> = {
  claude_code: 'A coding agent in a terminal',
  cursor: 'An editor',
};

const label = ref('');
const days = ref<McpConnectionTermDays>(MCP_CONNECTION_DEFAULT_DAYS);
const client = ref<McpClientId>(MCP_CLIENTS[0]!.id);
const submitting = ref(false);
const submitError = ref<string | null>(null);

const isOpen = computed({
  get: () => props.open,
  set: (v: boolean) => emit('update:open', v),
});

function reset() {
  label.value = '';
  days.value = MCP_CONNECTION_DEFAULT_DAYS;
  client.value = MCP_CLIENTS[0]!.id;
  submitError.value = null;
  submitting.value = false;
}

watch(
  () => props.open,
  (open) => {
    if (open) reset();
  },
);

const canSubmit = computed(() => label.value.trim().length > 0 && !submitting.value);

async function onSubmit() {
  if (!canSubmit.value) return;
  submitting.value = true;
  submitError.value = null;
  try {
    const created = await store.create({ label: label.value.trim(), days: days.value });
    emit('created', created, client.value);
  } catch (err) {
    submitError.value =
      (err as Error).message || 'The key could not be created. Nothing was saved; try again.';
  } finally {
    submitting.value = false;
  }
}
</script>

<template>
  <DialogRoot v-model:open="isOpen">
    <DialogPortal>
      <DialogOverlay
        class="data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 fixed inset-0 z-50 bg-black/80"
      />
      <DialogContent
        class="bg-background data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 data-[state=closed]:zoom-out-95 data-[state=open]:zoom-in-95 fixed top-1/2 left-1/2 z-50 grid max-h-[90vh] w-full max-w-xl -translate-x-1/2 -translate-y-1/2 gap-4 overflow-y-auto rounded-lg border p-6 shadow-lg duration-200"
        data-connection-create
      >
        <div class="flex flex-col gap-1">
          <DialogTitle class="text-foreground text-lg font-semibold">
            Connect a client
          </DialogTitle>
          <DialogDescription class="text-muted-foreground text-sm">
            Each client gets a key of its own, so one can be revoked without
            touching the others. The key is shown once, right after it is
            created.
          </DialogDescription>
        </div>

        <form class="flex flex-col gap-5" @submit.prevent="onSubmit">
          <div class="grid gap-2">
            <Label for="mcpConnection-label">Label</Label>
            <Input
              id="mcpConnection-label"
              v-model="label"
              placeholder="Laptop, coding agent"
              autocomplete="off"
              :maxlength="MCP_CONNECTION_LABEL_MAX"
            />
            <p class="text-xs text-muted-foreground">
              Shown in the list, so you know which client to revoke later.
            </p>
          </div>

          <div class="grid gap-2">
            <Label>Lasts</Label>
            <div class="flex flex-wrap gap-2">
              <button
                v-for="term in MCP_CONNECTION_TERMS_DAYS"
                :key="term"
                type="button"
                class="rounded-md border px-3 py-1.5 text-sm transition-colors"
                :class="
                  days === term
                    ? 'border-primary bg-primary text-primary-foreground'
                    : 'hover:bg-muted/40'
                "
                :aria-pressed="days === term"
                :data-term="term"
                @click="days = term"
              >
                {{ term }} days
              </button>
            </div>
            <p class="text-xs text-muted-foreground">
              The key stops working by itself after that. You can revoke it sooner.
            </p>
          </div>

          <div class="grid gap-2">
            <Label>Client</Label>
            <div class="flex flex-wrap gap-2">
              <button
                v-for="option in MCP_CLIENTS"
                :key="option.id"
                type="button"
                class="flex flex-col items-start rounded-md border px-3 py-1.5 text-left text-sm transition-colors"
                :class="
                  client === option.id
                    ? 'border-primary bg-primary text-primary-foreground'
                    : 'hover:bg-muted/40'
                "
                :aria-pressed="client === option.id"
                :data-client="option.id"
                @click="client = option.id"
              >
                <span class="font-medium">{{ option.name }}</span>
                <span class="text-xs opacity-80">{{ CLIENT_KINDS[option.id] }}</span>
              </button>
            </div>
            <p class="text-xs text-muted-foreground">
              Only picks which steps are shown next. The key works in any MCP client.
            </p>
          </div>

          <p v-if="submitError" class="text-xs text-destructive" role="alert" data-submit-error>
            {{ submitError }}
          </p>
        </form>

        <div class="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button
            type="button"
            variant="outline"
            @click="emit('update:open', false)"
          >
            Cancel
          </Button>
          <Button :disabled="!canSubmit" @click="onSubmit">
            {{ submitting ? 'Creating…' : 'Create key' }}
          </Button>
        </div>
      </DialogContent>
    </DialogPortal>
  </DialogRoot>
</template>
