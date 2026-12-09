<script setup lang="ts">
/**
 * A small Monaco editor for one JSON text with v-model, for places that have
 * no store behind them — a template's files (RANCH-52). For an
 * agent.config.json it shows the runtime default at the end of each key's
 * line, as the agent Files editor does. Browser only: wrap in <ClientOnly>.
 */
import type * as Monaco from 'monaco-editor';
import { monacoTheme, useMonaco } from '#agentFile/composables/useMonaco';
import { attachConfigHints } from '#agentFile/composables/useConfigHints';
import { isAgentConfigPath } from '#agentFile/utils/agentConfigDefaults';

const props = defineProps<{
  modelValue: string;
  /** Names the model and decides whether the config hints are shown. */
  path: string;
  readOnly?: boolean;
}>();

const emit = defineEmits<{
  (e: 'update:modelValue', v: string): void;
  /** false while the text is not valid JSON. */
  (e: 'valid', v: boolean): void;
}>();

const uid = useId();
const host = ref<HTMLDivElement | null>(null);
const bootError = ref<string | null>(null);
let editor: Monaco.editor.IStandaloneCodeEditor | null = null;
let model: Monaco.editor.ITextModel | null = null;
let applying = false;
const disposables: Monaco.IDisposable[] = [];

onMounted(async () => {
  if (!host.value) return;
  try {
    const monaco = await useMonaco();
    model = monaco.editor.createModel(
      props.modelValue,
      'json',
      monaco.Uri.parse(`ranch-template://${uid}/${encodeURIComponent(props.path)}`),
    );
    editor = monaco.editor.create(host.value, {
      model,
      automaticLayout: true,
      minimap: { enabled: false },
      fontSize: 12,
      lineNumbers: 'on',
      scrollBeyondLastLine: false,
      theme: monacoTheme(),
      readOnly: props.readOnly === true,
      tabSize: 2,
    });
    const observer = new MutationObserver(() => monaco.editor.setTheme(monacoTheme()));
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
    disposables.push(
      { dispose: () => observer.disconnect() },
      editor.onDidChangeModelContent(() => {
        if (!applying && editor) emit('update:modelValue', editor.getValue());
      }),
      monaco.editor.onDidChangeMarkers(() => {
        if (!model) return;
        const errors = monaco.editor
          .getModelMarkers({ resource: model.uri })
          .filter((m) => m.severity === monaco.MarkerSeverity.Error);
        emit('valid', errors.length === 0);
      }),
      attachConfigHints(monaco, editor, () => isAgentConfigPath(props.path)),
    );
  } catch (err) {
    bootError.value = (err as Error).message || 'Editor failed to load';
  }
});

watch(
  () => props.modelValue,
  (next) => {
    if (!model || model.getValue() === next) return;
    applying = true;
    model.setValue(next);
    applying = false;
  },
);

watch(
  () => props.readOnly,
  (ro) => editor?.updateOptions({ readOnly: ro === true }),
);

onBeforeUnmount(() => {
  for (const d of disposables) d.dispose();
  editor?.dispose();
  model?.dispose();
});
</script>

<template>
  <div class="relative min-h-[280px] flex-1 overflow-hidden rounded-md border">
    <div ref="host" class="absolute inset-0" data-json-editor />
    <div
      v-if="bootError"
      class="absolute inset-0 flex items-center justify-center bg-background/80 p-4 text-xs text-destructive"
    >
      {{ bootError }}
    </div>
  </div>
</template>
