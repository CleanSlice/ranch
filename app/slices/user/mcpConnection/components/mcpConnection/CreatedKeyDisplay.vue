<script setup lang="ts">
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from '#theme/components/ui/sheet';
import { maskedClientKey, type ICreatedMcpConnection } from '#mcpConnection/domain';
import {
  MCP_SERVER_NAME,
  mcpClientSteps,
  type McpClientId,
} from '#mcpConnection/utils/clientSteps';

/**
 * The one time a key is on screen (RANCH-121). The key lives in this
 * component's own state and nowhere else: not in the store, not in the
 * address, not in storage. `show()` puts it here, closing drops it.
 *
 * It closes by its own buttons only: a click beside it or Escape would lose
 * a key that cannot be shown again. Twin of the admin console's sheet.
 */
const emit = defineEmits<{
  /** The key is gone from memory; the page reads its list again. */
  (event: 'closed'): void;
}>();

const store = useMcpConnectionStore();

const shown = ref<{ key: string; label: string; prefix: string; client: McpClientId } | null>(
  null,
);
const copied = ref<'key' | 'steps' | null>(null);

function show(created: ICreatedMcpConnection, client: McpClientId) {
  copied.value = null;
  shown.value = {
    key: created.key,
    label: created.connection.label,
    prefix: created.connection.prefix,
    client,
  };
}
defineExpose({ show });

function close() {
  shown.value = null;
  copied.value = null;
  emit('closed');
}

const steps = computed(() => (shown.value ? mcpClientSteps(shown.value.client) : null));
const stepsText = computed(() =>
  shown.value && steps.value
    ? steps.value.text(store.serverUrl ?? '', shown.value.key)
    : '',
);

async function copy(what: 'key' | 'steps') {
  const text = what === 'key' ? shown.value?.key : stepsText.value;
  if (!text) return;
  try {
    await navigator.clipboard.writeText(text);
    copied.value = what;
    setTimeout(() => {
      if (copied.value === what) copied.value = null;
    }, 2000);
  } catch {
    /* clipboard unavailable: the text is selectable */
  }
}

const COPY_BUTTON =
  'inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-full border px-4 text-sm font-medium transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60';
</script>

<template>
  <Sheet
    :open="shown !== null"
    @update:open="(v: boolean) => { if (!v) close(); }"
  >
    <SheetContent
      side="right"
      class="w-full sm:max-w-xl"
      :close-label="$t('connect.close')"
      data-connection-key
      @interact-outside.prevent
      @escape-key-down.prevent
    >
      <SheetHeader>
        <SheetTitle class="flex items-center gap-2">
          <Icon name="check" :size="18" class="text-emerald-400" aria-hidden="true" />
          {{ $t('connect.key_title') }}
        </SheetTitle>
        <SheetDescription>{{ $t('connect.key_body') }}</SheetDescription>
      </SheetHeader>

      <div v-if="shown && steps" class="flex flex-1 flex-col gap-5 overflow-y-auto p-4">
        <p
          class="m-0 flex items-start gap-2 rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-100"
          data-connection-key-once
        >
          <Icon name="triangle-alert" :size="16" class="mt-0.5" aria-hidden="true" />
          <span>
            {{
              $t('connect.key_once', {
                end: maskedClientKey(shown.prefix),
                label: shown.label,
              })
            }}
          </span>
        </p>

        <div class="grid gap-2">
          <span class="text-sm font-medium">{{ $t('connect.key') }}</span>
          <div class="flex flex-wrap items-stretch gap-2">
            <code
              class="min-w-0 flex-1 overflow-x-auto rounded-xl bg-muted p-3 font-mono text-xs"
              data-connection-key-value
            >{{ shown.key }}</code>
            <button type="button" :class="COPY_BUTTON" @click="copy('key')">
              <Icon :name="copied === 'key' ? 'check' : 'copy'" :size="16" />
              {{ $t(copied === 'key' ? 'connect.copied' : 'connect.copy') }}
            </button>
          </div>
        </div>

        <div class="grid gap-2">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <span class="text-sm font-medium">
              {{ $t('connect.steps_title', { client: steps.name }) }}
            </span>
            <button type="button" :class="COPY_BUTTON" @click="copy('steps')">
              <Icon :name="copied === 'steps' ? 'check' : 'copy'" :size="16" />
              {{ $t(copied === 'steps' ? 'connect.copied' : 'connect.copy') }}
            </button>
          </div>
          <p class="m-0 text-xs text-muted-foreground">
            {{
              steps.file
                ? $t('connect.steps_file', { file: steps.file, name: MCP_SERVER_NAME })
                : $t('connect.steps_terminal')
            }}
          </p>
          <pre
            class="m-0 overflow-x-auto rounded-xl bg-muted p-3 font-mono text-xs"
            data-connection-steps
          ><code>{{ stepsText }}</code></pre>
        </div>
      </div>

      <SheetFooter>
        <button
          type="button"
          class="min-h-11 rounded-full bg-primary px-5 text-sm font-semibold text-primary-foreground transition hover:opacity-90"
          data-connection-key-done
          @click="close"
        >
          {{ $t('connect.done') }}
        </button>
      </SheetFooter>
    </SheetContent>
  </Sheet>
</template>
