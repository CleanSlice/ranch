<script setup lang="ts">
import {
  EMBED_AGENT_PLACEHOLDER,
  embedBaseline,
  embedInit,
  embedScript,
  embedSpans,
  embedStyles,
  embedToken,
  markEmbedChanges,
  type EmbedOutputs,
  type IEmbedConfig,
  type IEmbedLine,
} from '#common/utils/embedSnippet';

/**
 * The code at the foot of the "Put it on your site" panel (RANCH-48): the
 * script tag, the same as `init()`, the variables alone, and for a private
 * agent the call its backend makes. Only what differs from the widget's
 * defaults is written, and those lines are marked.
 */
const { config, output } = useEmbedPanel();
const { t } = useI18n();

const folded = ref(false);
const copied = ref(false);

const outputs = computed<EmbedOutputs[]>(() =>
  config.value.access === 'private' ? ['script', 'init', 'css', 'token'] : ['script', 'init', 'css'],
);
// The token is a private agent's business: back to the script when it goes.
watch(outputs, (list) => {
  if (!list.includes(output.value)) output.value = 'script';
});

function build(kind: EmbedOutputs, from: IEmbedConfig): IEmbedLine[] {
  if (kind === 'init') return embedInit(from);
  if (kind === 'css') return embedStyles(from, t('embed.css_empty'));
  if (kind === 'token') {
    return embedToken(from, { before: t('embed.token_before'), after: t('embed.token_after') });
  }
  return embedScript(from);
}

const lines = computed(() => {
  const kind = output.value;
  const now = build(kind, config.value);
  // The token call has no defaults to differ from.
  return kind === 'token' ? now : markEmbedChanges(now, build(kind, embedBaseline(config.value)));
});

// A line that has just changed lights up once. Told by what the previous
// render of the SAME output held; switching the output lights nothing.
const fresh = ref<Set<string>>(new Set());
let before: { kind: EmbedOutputs; texts: Set<string> } | null = null;
watch(
  lines,
  (now) => {
    const kind = output.value;
    const known = before && before.kind === kind ? before.texts : null;
    fresh.value = new Set(
      known ? now.filter((entry) => entry.changed && !known.has(entry.text)).map((entry) => entry.text) : [],
    );
    before = { kind, texts: new Set(now.map((entry) => entry.text)) };
  },
  { immediate: true },
);

const notes = computed(() => {
  const list: { key: string; warn: boolean }[] = [{ key: `embed.foot_${output.value}`, warn: false }];
  if (config.value.access === 'public') list.push({ key: 'embed.foot_public', warn: true });
  if (config.value.agentId.trim() === EMBED_AGENT_PLACEHOLDER || !config.value.agentId.trim()) {
    list.push({ key: 'embed.foot_agent', warn: true });
  }
  return list;
});

// On a phone the panel is a sheet over half the screen: the code starts
// folded there, so the fields have room; one press opens it.
onMounted(() => {
  if (window.matchMedia('(max-width: 720px)').matches) folded.value = true;
});

let copiedTimer: ReturnType<typeof setTimeout> | undefined;
async function copy() {
  const text = lines.value.map((entry) => entry.text).join('\n');
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    // No clipboard here (an insecure page, a refusal): the code is on screen
    // to be selected by hand, and the button must not claim otherwise.
    return;
  }
  copied.value = true;
  clearTimeout(copiedTimer);
  copiedTimer = setTimeout(() => (copied.value = false), 1400);
}
onBeforeUnmount(() => clearTimeout(copiedTimer));
</script>

<template>
  <div class="land-embed-code" :class="{ 'is-folded': folded }" data-embed-code>
    <div class="land-embed-code__bar">
      <div class="land-embed-seg" role="group" :aria-label="$t('embed.output_label')">
        <button
          v-for="kind in outputs"
          :key="kind"
          type="button"
          :aria-pressed="output === kind"
          :data-embed-output="kind"
          @click="output = kind"
        >
          {{ $t(`embed.out_${kind}`) }}
        </button>
      </div>
      <span class="land-embed-code__gap" />
      <button
        type="button"
        class="land-embed-icon"
        :aria-label="$t(folded ? 'embed.unfold' : 'embed.fold')"
        :aria-expanded="!folded"
        @click="folded = !folded"
      >
        <Icon :name="folded ? 'chevron-up' : 'chevron-down'" :size="15" />
      </button>
      <button
        type="button"
        class="land-embed-code__copy"
        :class="{ 'is-done': copied }"
        data-embed-copy
        @click="copy"
      >
        {{ $t(copied ? 'embed.copied' : 'embed.copy') }}
      </button>
    </div>
    <!-- Text only: every span is the line's own characters, never markup. -->
    <!-- Kept in the page when folded, so the fold can slide; inert meanwhile. -->
    <div class="land-embed-code__fold" :inert="folded" :aria-hidden="folded">
    <div class="land-embed-code__sheet">
    <pre class="land-embed-code__out" data-embed-out><code class="land-embed-code__lines"><span
        v-for="(entry, index) in lines"
        :key="`${index}:${entry.text}`"
        class="land-embed-code__line"
        :class="{ 'is-changed': entry.changed, 'is-fresh': fresh.has(entry.text) }"
      ><span
          v-for="(span, at) in embedSpans(entry)"
          :key="at"
          :class="`is-${span.tone}`"
        >{{ span.text }}</span>{{ entry.text ? '' : ' ' }}</span></code></pre>
    <div class="land-embed-code__foot">
      <span v-for="note in notes" :key="note.key" :class="{ 'is-warn': note.warn }">{{ $t(note.key) }}</span>
    </div>
    </div>
    </div>
  </div>
</template>

<style scoped>
.land-embed-code {
  display: flex;
  flex-direction: column;
  min-height: 180px;
  border-top: 1px solid var(--land-border);
  background: rgba(4, 3, 7, 0.6);
  flex: none;
  transition: min-height 0.36s cubic-bezier(0.4, 0, 0.2, 1);
}
.land-embed-code.is-folded {
  min-height: 0;
}
/* The fold: a grid row from 1fr to 0fr slides the code down under the bar,
   whatever height it had. */
.land-embed-code__fold {
  display: grid;
  grid-template-rows: 1fr;
  flex: 1 1 auto;
  min-height: 0;
  transition: grid-template-rows 0.36s cubic-bezier(0.4, 0, 0.2, 1);
}
.land-embed-code.is-folded .land-embed-code__fold {
  grid-template-rows: 0fr;
}
.land-embed-code__sheet {
  display: flex;
  flex-direction: column;
  min-height: 0;
  /* The cap is here, not on the block: the row then slides over the height
     that is seen, not over the full length of the code. 40% of the panel. */
  max-height: calc(40vh - 55px);
  overflow: hidden;
}
.land-embed-code__bar {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 9px 12px 8px 14px;
  flex: none;
}
.land-embed-code__gap {
  flex: 1;
}
.land-embed-code__copy {
  border: 1px solid rgba(245, 161, 107, 0.5);
  background: rgba(245, 161, 107, 0.12);
  color: #ffd9bd;
  border-radius: 9px;
  padding: 5px 12px;
  font: inherit;
  font-size: 12.5px;
  font-weight: 600;
  cursor: pointer;
}
.land-embed-code__copy.is-done {
  border-color: #5fd39a;
  color: #5fd39a;
  background: rgba(95, 211, 154, 0.1);
}
.land-embed-code__copy:focus-visible {
  outline: 2px solid var(--land-orange);
  outline-offset: 2px;
}
.land-embed-code__out {
  flex: 1;
  min-height: 0;
  margin: 0;
  padding: 4px 0 12px;
  overflow: auto;
  font: 12.5px/1.65 var(--land-mono);
  color: #e9e2ee;
}
/* As wide as the longest line, so a mark runs the whole of a line that
   scrolls sideways, not only what is in view. */
.land-embed-code__lines {
  display: block;
  width: max-content;
  min-width: 100%;
  font: inherit;
}
.land-embed-code__line {
  display: block;
  padding: 0 14px;
  white-space: pre;
  border-left: 2px solid transparent;
}
.land-embed-code__line.is-changed {
  background: rgba(245, 161, 107, 0.07);
  border-left-color: var(--land-orange);
}
.land-embed-code__line.is-fresh {
  animation: land-embed-flash 1.1s ease-out;
}
@keyframes land-embed-flash {
  0% {
    background: rgba(245, 161, 107, 0.35);
  }
  100% {
    background: rgba(245, 161, 107, 0.07);
  }
}
.land-embed-code__line .is-tag {
  color: #d8b8ee;
}
.land-embed-code__line .is-name {
  color: #a9c7ff;
}
.land-embed-code__line .is-value {
  color: #f6c9ab;
}
.land-embed-code__line .is-comment {
  color: var(--land-text-3);
}
.land-embed-code__foot {
  display: flex;
  flex-direction: column;
  gap: 3px;
  /* An edge above the notes: a line of code cut by the scroll ends at it. */
  border-top: 1px solid var(--land-border);
  padding: 7px 14px 10px;
  font-size: 12px;
  line-height: 1.45;
  color: var(--land-text-3);
  flex: none;
}
.land-embed-code__foot .is-warn {
  color: #f3c26b;
}
/* A phone: the panel is a sheet of 60vh. */
@media (max-width: 720px) {
  .land-embed-code__sheet {
    max-height: calc(24vh - 55px);
  }
}
@media (prefers-reduced-motion: reduce) {
  .land-embed-code,
  .land-embed-code__fold {
    transition: none;
  }
  .land-embed-code__line.is-fresh {
    animation: none;
  }
}
</style>
