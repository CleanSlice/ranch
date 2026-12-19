<script setup lang="ts">
import { Button } from '#theme/components/ui/button';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from '#theme/components/ui/sheet';
import type { ISource, ISourcePreview } from '#reins/stores/knowledge';
import { formatBytes } from '#reins/domain';
import { previewKind, type PreviewKind } from '#reins/utils/previewKind';

const props = defineProps<{
  knowledgeId: string;
  source: ISource | null;
}>();
const emit = defineEmits<{ close: [] }>();

const store = useKnowledgeStore();

const preview = ref<ISourcePreview | null>(null);
const text = ref<string | null>(null);
const loading = ref(false);
const errorMessage = ref<string | null>(null);
// URLs handed to "Open in new tab". Revoking one while that tab still loads
// would blank it, so they outlive the sheet and go on unmount only.
const externalUrls: string[] = [];

// What the sheet frames, draws or shows as text is decided by an explicit
// list (`#reins/utils/previewKind`). Office formats fall through to "none":
// no plugin renders them client-side, so the sheet offers the download
// instead. An HTML page or an SVG is shown as its source text.
function kindFor(contentType: string, source: ISource | null): PreviewKind {
  return previewKind(contentType, source?.mimeType);
}

const kind = computed<PreviewKind>(() =>
  preview.value ? kindFor(preview.value.contentType, props.source) : 'none',
);

const open = computed(() => props.source !== null);

function reset() {
  preview.value?.revoke();
  preview.value = null;
  text.value = null;
  errorMessage.value = null;
}

async function load(source: ISource) {
  reset();
  loading.value = true;
  try {
    const p = await store.previewSource(props.knowledgeId, source.id);
    // The user may have clicked another row (or closed the sheet) while this
    // one was in flight; a stale response must neither show nor leak its URL.
    if (props.source?.id !== source.id) {
      p.revoke();
      return;
    }
    preview.value = p;
    if (kindFor(p.contentType, source) === 'text') {
      text.value = await p.blob.text();
    }
  } catch (err: unknown) {
    if (props.source?.id !== source.id) return;
    const e = err as {
      response?: { data?: { message?: string } };
      message?: string;
    };
    errorMessage.value =
      e?.response?.data?.message ?? e?.message ?? 'Could not load this source';
  } finally {
    if (props.source?.id === source.id) loading.value = false;
  }
}

watch(
  () => props.source,
  (source) => {
    if (source) void load(source);
    else reset();
  },
  { immediate: true },
);

onBeforeUnmount(() => {
  reset();
  for (const url of externalUrls) URL.revokeObjectURL(url);
  externalUrls.length = 0;
});

// A new tab shows the blob as a page of this console's origin, so only a
// type the store made an address for (the viewable list) may open in one.
const canOpenInTab = computed(() => !!preview.value?.url);

function openInNewTab() {
  if (!preview.value?.url) return;
  // Fresh URL for the other tab so closing this sheet cannot pull it away.
  const url = URL.createObjectURL(preview.value.blob);
  externalUrls.push(url);
  window.open(url, '_blank', 'noopener');
}

async function download() {
  if (!props.source) return;
  await store.downloadSource(props.knowledgeId, props.source.id);
}
</script>

<template>
  <Sheet :open="open" @update:open="(v: boolean) => !v && emit('close')">
    <SheetContent side="right" class="flex w-full flex-col sm:max-w-3xl">
      <SheetHeader>
        <SheetTitle class="truncate pr-6" :title="source?.name">
          {{ source?.name ?? '' }}
        </SheetTitle>
        <SheetDescription v-if="preview">
          {{ preview.contentType.split(';')[0] }} · {{ formatBytes(preview.size) }}
        </SheetDescription>
      </SheetHeader>

      <div class="min-h-0 flex-1 overflow-hidden px-4">
        <div v-if="loading" class="py-6 text-sm text-muted-foreground">
          Loading…
        </div>
        <p v-else-if="errorMessage" class="py-6 text-sm text-destructive">
          {{ errorMessage }}
        </p>
        <!-- Only a PDF is framed. The address is a blob typed with what the
             API answered, and this branch is taken only when that type is
             application/pdf: the browser hands the bytes to its PDF viewer,
             which draws them or fails, and never reads them as a page. The
             frame has no sandbox attribute because Chromium does not start
             its PDF viewer in a sandboxed frame; it shows a broken page. -->
        <iframe
          v-else-if="preview?.url && kind === 'frame'"
          :src="preview.url"
          :title="source?.name"
          class="h-full w-full rounded-md border bg-white"
        />
        <div
          v-else-if="preview?.url && kind === 'image'"
          class="flex h-full items-center justify-center overflow-auto rounded-md border bg-muted/40 p-3"
        >
          <img
            :src="preview.url"
            :alt="source?.name"
            class="max-h-full max-w-full object-contain"
          />
        </div>
        <pre
          v-else-if="preview && kind === 'text'"
          class="h-full overflow-auto rounded-md border bg-muted/40 p-3 text-xs whitespace-pre-wrap break-words"
        >{{ text ?? '' }}</pre>
        <div
          v-else-if="preview"
          class="rounded-md border border-dashed p-6 text-center text-sm text-muted-foreground"
        >
          No inline preview for this file type. Download it to open locally.
        </div>
      </div>

      <SheetFooter class="gap-2">
        <Button v-if="canOpenInTab" variant="outline" @click="openInNewTab">
          Open in new tab
        </Button>
        <Button :disabled="!source" @click="download">Download</Button>
      </SheetFooter>
    </SheetContent>
  </Sheet>
</template>
