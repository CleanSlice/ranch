<script setup lang="ts">
import { devTerminal } from '#common/utils/installSetup';

const lines = devTerminal();
</script>

<template>
  <!-- Real text, not a picture: it can be read, selected and translated by
       the browser. The lines come from installSetup (the CLI's own strings). -->
  <figure class="land-term land-card" :aria-label="$t('install.terminal_label')">
    <div class="land-term__bar" aria-hidden="true">
      <i /><i /><i />
      <span>~ / ranch</span>
    </div>
    <pre class="land-term__body"><code><span
      v-for="(line, i) in lines"
      :key="i"
      class="land-term__line"
      :class="[line.tone ? `is-${line.tone}` : '', line.mark ? 'is-mark' : '']"
      :style="{ '--i': i }"
    ><span class="land-term__text">{{ line.text }}</span><span v-if="line.mark" class="land-term__tag">{{ $t(`install.address_${line.mark}`) }}</span></span></code></pre>
  </figure>
</template>

<style scoped>
.land-term {
  margin: 0;
  overflow: hidden;
  background: linear-gradient(180deg, rgba(20, 15, 27, 0.95), rgba(12, 9, 16, 0.98));
}
.land-term__bar {
  display: flex;
  align-items: center;
  gap: 0.4rem;
  padding: 0.7rem 1rem;
  border-bottom: 1px solid var(--land-border);
}
.land-term__bar i {
  width: 0.65rem;
  height: 0.65rem;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.14);
}
.land-term__bar span {
  margin-left: 0.6rem;
  font-family: var(--land-mono);
  font-size: 0.72rem;
  color: var(--land-text-3);
}
.land-term__body {
  margin: 0;
  padding: 1rem 0 1.1rem;
  overflow-x: auto;
  font-family: var(--land-mono);
  font-size: clamp(0.72rem, 0.68rem + 0.2vw, 0.82rem);
  line-height: 1.75;
  color: var(--land-text-2);
}
.land-term__line {
  display: flex;
  align-items: center;
  gap: 1rem;
  padding: 0 1.25rem;
  white-space: pre;
}
.land-term__text {
  flex: 0 1 auto;
}
.land-term__line.is-prompt {
  color: var(--land-text);
}
.land-term__line.is-start {
  color: #d8b8ee;
}
.land-term__line.is-ok {
  color: #8fd8b0;
}
.land-term__line.is-muted {
  color: var(--land-text-3);
}
/* The three addresses: the answer to "did it start?" */
.land-term__line.is-mark {
  background: linear-gradient(90deg, rgba(245, 161, 107, 0.14), rgba(245, 161, 107, 0));
  box-shadow: inset 2px 0 0 var(--land-orange);
  color: var(--land-text);
}
.land-term__tag {
  margin-left: auto;
  padding: 0 0.55rem;
  border: 1px solid rgba(245, 161, 107, 0.45);
  border-radius: 999px;
  font-size: 0.68rem;
  line-height: 1.6;
  color: var(--land-orange);
  white-space: nowrap;
}

/* On a phone the line already scrolls sideways; the list above the terminal
   names the three addresses, so the tags step aside. */
@media (max-width: 639px) {
  .land-term__tag {
    display: none;
  }
}

/* The run plays once when the terminal comes into view (the page's reveal
   observer adds .is-in to the step). Reduced motion: all lines at once.
   No :global() here: Vue drops what follows it, and the rule then animates
   every revealed element of the landing. */
@media (prefers-reduced-motion: no-preference) {
  [data-reveal] .land-term__line {
    opacity: 0;
  }
  [data-reveal].is-in .land-term__line {
    animation: land-term-line 0.35s var(--land-ease) both;
    animation-delay: calc(0.25s + var(--i) * 0.16s);
  }
}
@keyframes land-term-line {
  from {
    opacity: 0;
    transform: translateY(4px);
  }
  to {
    opacity: 1;
    transform: none;
  }
}
</style>
