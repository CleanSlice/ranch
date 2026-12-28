<script setup lang="ts">
import type { ChatExportFormat, IChatSession } from '#chat/stores/chat';
import type { INavMapItem } from '#chat/utils/transcript';
import { useFormat } from '#common/composables/useFormat';

/**
 * A closed conversation at a glance (CLEAN-248): how long it was and when,
 * its summary and what was read out of it, the way to any message, and the
 * export. The side block of the old conversation page, whole; where it
 * stands — beside the messages or over them — is the reading view's choice.
 */
const props = defineProps<{
  session: IChatSession;
  navItems: INavMapItem[];
  /**
   * The messages are still on their way, so there is nothing to navigate
   * yet. Navigation keeps its place as a placeholder rather than being
   * absent and then pushing Export down when it arrives (CLEAN-253).
   */
  navPending?: boolean;
}>();
defineEmits<{
  jump: [messageId: string];
  export: [format: ChatExportFormat];
}>();

const format = useFormat();

// The outline of Navigation while the messages load: one line per message
// the conversation is known to have, up to the nine that fill the real
// block's height (it scrolls beyond 16 rem). Sized this way the outline is as
// tall as what replaces it, and Export below does not move.
const NAV_PLACEHOLDER_MAX = 9;
const NAV_PLACEHOLDER_WIDTHS = ['w-4/5', 'w-3/5', 'w-11/12', 'w-2/3', 'w-3/4'];
const navPlaceholder = computed(() => {
  const rows = Math.min(NAV_PLACEHOLDER_MAX, Math.max(1, props.session.messageCount));
  return Array.from(
    { length: rows },
    (_, i) => NAV_PLACEHOLDER_WIDTHS[i % NAV_PLACEHOLDER_WIDTHS.length]!,
  );
});

const EXPORT_FORMATS: ChatExportFormat[] = ['json', 'markdown', 'csv'];

// A sentiment the console knows is shown through its key; the mapper has
// already folded anything else into 'neutral'.
const SENTIMENT_KEYS: Record<string, string> = {
  positive: 'session.sentiment_positive',
  neutral: 'session.sentiment_neutral',
  negative: 'session.sentiment_negative',
  mixed: 'session.sentiment_mixed',
};
const sentimentKey = (sentiment: string): string | null => SENTIMENT_KEYS[sentiment] ?? null;

</script>

<template>
  <div class="flex flex-col gap-[18px] p-4" data-overview>
    <div class="flex items-center gap-1">
      <h2 class="m-0 flex-1 text-[15px] font-semibold">{{ $t('session.overview') }}</h2>
      <Icon name="download" :size="15" class="mr-1 text-muted-foreground" aria-hidden="true" />
      <button
        v-for="f in EXPORT_FORMATS"
        :key="f"
        type="button"
        class="h-[34px] rounded-[9px] px-2 text-[13px] text-[#cfc5d3] transition hover:bg-white/[0.07]"
        :aria-label="`${$t('session.export')}: ${f}`"
        :title="$t('session.export')"
        @click="$emit('export', f)"
      >
        {{ f === 'markdown' ? 'MD' : f.toUpperCase() }}
      </button>
    </div>

    <dl class="overview__facts m-0 text-[13.5px]">
      <dt>{{ $t('session.meta_messages') }}</dt>
      <dd>{{ format.number(session.messageCount) }}</dd>
      <dt>{{ $t('session.meta_activity') }}</dt>
      <dd :title="format.stampTitle(session.lastMessageAt)">{{ format.stamp(session.lastMessageAt) || '—' }}</dd>
      <template v-if="session.insights">
        <dt>{{ $t('session.outcome') }}</dt>
        <dd class="first-letter:uppercase">
          {{ $t(session.insights.resolved ? 'session.resolved' : 'session.unresolved') }}
        </dd>
        <dt>{{ $t('session.mood') }}</dt>
        <dd class="first-letter:uppercase">
          {{
            sentimentKey(session.insights.sentiment)
              ? $t(sentimentKey(session.insights.sentiment)!)
              : session.insights.sentiment
          }}
        </dd>
        <dt>{{ $t('session.language') }}</dt>
        <!-- An ISO 639-1 code, or 'unknown' when none was detected. -->
        <dd class="first-letter:uppercase">
          {{
            session.insights.language === 'unknown'
              ? $t('value.unknown')
              : format.languageName(session.insights.language)
          }}
        </dd>
      </template>
    </dl>

    <section>
      <h3 class="m-0 mb-1.5 text-[13px] font-semibold">{{ $t('session.insights_title') }}</h3>
      <p class="m-0 text-sm leading-[1.55]" :class="session.summary ? 'text-[#cfc5d3]' : 'text-muted-foreground'">
        {{ session.summary || $t('session.no_summary') }}
      </p>
    </section>

    <section v-if="session.insights?.topics?.length">
      <h3 class="m-0 mb-2 text-[13px] font-semibold">{{ $t('session.topics') }}</h3>
      <div class="flex flex-wrap gap-1.5">
        <span
          v-for="topic in session.insights.topics"
          :key="topic"
          class="rounded-lg bg-[#2a2131] px-2.5 py-1 text-[13px]"
        >
          {{ topic }}
        </span>
      </div>
    </section>

    <!-- Navigation, or its outline while the messages load: rows of the real
         list's height, so nothing moves when they land. -->
    <section
      v-if="navPending && !navItems.length"
      role="status"
      aria-busy="true"
      data-overview-nav="loading"
    >
      <h3 class="m-0 mb-2 text-[13px] font-semibold">{{ $t('session.navigation') }}</h3>
      <span class="sr-only">{{ $t('session.loading') }}</span>
      <div class="flex max-h-64 flex-col overflow-hidden" aria-hidden="true">
        <div
          v-for="(width, i) in navPlaceholder"
          :key="i"
          class="flex h-7 shrink-0 items-center gap-2"
        >
          <span class="size-[7px] shrink-0 rounded-full bg-muted" />
          <span class="h-3 animate-pulse rounded bg-muted" :class="width" />
        </div>
      </div>
    </section>
    <ChatHistoryNavMap v-else :items="navItems" @jump="(id: string) => $emit('jump', id)" />
  </div>
</template>

<style scoped>
.overview__facts {
  display: grid;
  grid-template-columns: auto 1fr;
  gap: 9px 16px;
}
.overview__facts dt {
  color: var(--muted-foreground);
}
.overview__facts dd {
  margin: 0;
  text-align: right;
}
</style>
