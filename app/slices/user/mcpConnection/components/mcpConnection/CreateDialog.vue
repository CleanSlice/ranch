<script setup lang="ts">
import {
  DialogContent,
  DialogDescription,
  DialogOverlay,
  DialogPortal,
  DialogRoot,
  DialogTitle,
} from 'reka-ui';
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
 * Twin of the admin console's dialog.
 */
const props = defineProps<{ open: boolean }>();

const emit = defineEmits<{
  (event: 'update:open', value: boolean): void;
  (event: 'created', created: ICreatedMcpConnection, client: McpClientId): void;
}>();

const store = useMcpConnectionStore();

const label = ref('');
const days = ref<McpConnectionTermDays>(MCP_CONNECTION_DEFAULT_DAYS);
const client = ref<McpClientId>(MCP_CLIENTS[0]!.id);
const submitting = ref(false);
// Null when nothing failed; the API's sentence, or '' when it sent none and
// the console says its own.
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
    submitError.value = (err as Error).message || '';
  } finally {
    submitting.value = false;
  }
}

const choiceClass = (on: boolean) =>
  on ? 'border-primary bg-primary text-primary-foreground' : 'hover:bg-muted';
</script>

<template>
  <DialogRoot v-model:open="isOpen">
    <DialogPortal>
      <DialogOverlay class="fixed inset-0 z-50 bg-black/60" />
      <DialogContent
        class="fixed left-1/2 top-1/2 z-50 grid max-h-[90vh] w-[calc(100%-32px)] max-w-lg -translate-x-1/2 -translate-y-1/2 gap-4 overflow-y-auto rounded-2xl border bg-card p-5 text-card-foreground shadow-xl"
        data-connection-create
      >
        <div class="flex flex-col gap-1">
          <DialogTitle class="text-base font-semibold">
            {{ $t('connect.title') }}
          </DialogTitle>
          <DialogDescription class="text-sm text-muted-foreground">
            {{ $t('connect.dialog_body') }}
          </DialogDescription>
        </div>

        <form class="flex flex-col gap-5" @submit.prevent="onSubmit">
          <div class="grid gap-2">
            <label for="mcpConnection-label" class="text-sm font-medium">
              {{ $t('connect.label') }}
            </label>
            <input
              id="mcpConnection-label"
              v-model="label"
              type="text"
              autocomplete="off"
              :maxlength="MCP_CONNECTION_LABEL_MAX"
              :placeholder="$t('connect.label_placeholder')"
              class="min-h-11 w-full rounded-xl border bg-background px-3 text-sm outline-none transition focus-visible:ring-2 focus-visible:ring-primary/60"
            />
            <p class="m-0 text-xs text-muted-foreground">{{ $t('connect.label_hint') }}</p>
          </div>

          <div class="grid gap-2" role="group" aria-labelledby="mcpConnection-lasts">
            <span id="mcpConnection-lasts" class="text-sm font-medium">
              {{ $t('connect.lasts') }}
            </span>
            <div class="flex flex-wrap gap-2">
              <button
                v-for="term in MCP_CONNECTION_TERMS_DAYS"
                :key="term"
                type="button"
                class="min-h-11 rounded-xl border px-3 text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60"
                :class="choiceClass(days === term)"
                :aria-pressed="days === term"
                :data-term="term"
                @click="days = term"
              >
                {{ $t('connect.days', { count: term }) }}
              </button>
            </div>
            <p class="m-0 text-xs text-muted-foreground">{{ $t('connect.lasts_hint') }}</p>
          </div>

          <div class="grid gap-2" role="group" aria-labelledby="mcpConnection-client">
            <span id="mcpConnection-client" class="text-sm font-medium">
              {{ $t('connect.client') }}
            </span>
            <div class="flex flex-wrap gap-2">
              <button
                v-for="option in MCP_CLIENTS"
                :key="option.id"
                type="button"
                class="flex min-h-11 flex-col items-start justify-center rounded-xl border px-3 py-1.5 text-left text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60"
                :class="choiceClass(client === option.id)"
                :aria-pressed="client === option.id"
                :data-client="option.id"
                @click="client = option.id"
              >
                <span class="font-medium">{{ option.name }}</span>
                <span class="text-xs opacity-80">{{ $t(`connect.kind_${option.id}`) }}</span>
              </button>
            </div>
            <p class="m-0 text-xs text-muted-foreground">{{ $t('connect.client_hint') }}</p>
          </div>

          <p
            v-if="submitError !== null"
            class="m-0 text-sm text-destructive"
            role="alert"
            data-submit-error
          >
            {{ submitError || $t('connect.create_failed') }}
          </p>

          <div class="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <button
              type="button"
              class="min-h-11 rounded-full px-4 text-sm font-medium text-muted-foreground transition hover:text-foreground"
              @click="emit('update:open', false)"
            >
              {{ $t('connect.cancel') }}
            </button>
            <button
              type="submit"
              class="min-h-11 rounded-full bg-primary px-5 text-sm font-semibold text-primary-foreground transition hover:opacity-90 disabled:opacity-60"
              :disabled="!canSubmit"
              data-connection-create-submit
            >
              {{ $t(submitting ? 'connect.creating' : 'connect.create') }}
            </button>
          </div>
        </form>
      </DialogContent>
    </DialogPortal>
  </DialogRoot>
</template>
