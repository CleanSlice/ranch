<script setup lang="ts">
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from '#theme/components/ui/sheet';
import { Button } from '#theme/components/ui/button';
import { IconCopy, IconCheck, IconAlertTriangle } from '@tabler/icons-vue';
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
 * a key that cannot be shown again.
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
</script>

<template>
  <Sheet
    :open="shown !== null"
    @update:open="(v: boolean) => { if (!v) close(); }"
  >
    <SheetContent
      side="right"
      class="w-full sm:max-w-xl"
      data-connection-key
      @interact-outside.prevent
      @escape-key-down.prevent
    >
      <SheetHeader>
        <SheetTitle class="flex items-center gap-2">
          <IconCheck class="size-5 text-emerald-600" />
          Key created
        </SheetTitle>
        <SheetDescription>
          Copy it into your client now. Ranch keeps only a hash of it, so it
          cannot be shown again.
        </SheetDescription>
      </SheetHeader>

      <div v-if="shown && steps" class="flex flex-1 flex-col gap-5 overflow-y-auto p-4">
        <div
          class="flex items-start gap-2 rounded-md border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900 dark:border-amber-700 dark:bg-amber-950 dark:text-amber-100"
        >
          <IconAlertTriangle class="mt-0.5 size-4 shrink-0" />
          <span>
            <strong>This key is shown this once.</strong> After you close this
            panel only its end
            (<code class="font-mono">{{ maskedClientKey(shown.prefix) }}</code>)
            is visible. If it is lost, revoke “{{ shown.label }}” and connect again.
          </span>
        </div>

        <div class="grid gap-2">
          <span class="text-sm font-medium">Key</span>
          <div class="flex items-stretch gap-2">
            <code
              class="flex-1 overflow-x-auto rounded-md bg-muted p-3 font-mono text-xs"
              data-connection-key-value
            >{{ shown.key }}</code>
            <Button type="button" variant="outline" class="shrink-0" @click="copy('key')">
              <IconCheck v-if="copied === 'key'" class="size-4" />
              <IconCopy v-else class="size-4" />
              {{ copied === 'key' ? 'Copied' : 'Copy' }}
            </Button>
          </div>
        </div>

        <div class="grid gap-2">
          <div class="flex items-center justify-between gap-2">
            <span class="text-sm font-medium">Connect {{ steps.name }}</span>
            <Button type="button" size="sm" variant="outline" @click="copy('steps')">
              <IconCheck v-if="copied === 'steps'" class="size-4" />
              <IconCopy v-else class="size-4" />
              {{ copied === 'steps' ? 'Copied' : 'Copy' }}
            </Button>
          </div>
          <p class="text-xs text-muted-foreground">
            <template v-if="steps.file">
              Add this to
              <code class="rounded bg-muted px-1 py-0.5">{{ steps.file }}</code>.
              If the file already lists servers, add the
              <code class="rounded bg-muted px-1 py-0.5">{{ MCP_SERVER_NAME }}</code> entry to them.
            </template>
            <template v-else>
              Run this in a terminal. The address and the key are already in it.
            </template>
          </p>
          <pre
            class="overflow-x-auto rounded-md bg-muted p-3 font-mono text-xs"
            data-connection-steps
          ><code>{{ stepsText }}</code></pre>
        </div>
      </div>

      <SheetFooter>
        <Button data-connection-key-done @click="close">Done</Button>
      </SheetFooter>
    </SheetContent>
  </Sheet>
</template>
