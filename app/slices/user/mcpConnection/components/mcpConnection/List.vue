<script setup lang="ts">
import { useFormat } from '#common/composables/useFormat';
import {
  maskedClientKey,
  isMcpConnectionExpired,
  type IMcpConnectionData,
} from '#mcpConnection/domain';

/**
 * The person's connections as rows (RANCH-121). An expired row stays,
 * marked, and offers Remove where a live one offers Revoke: the request is
 * the same, the word says what it still does. Rows and not a table: this
 * console is also used on a phone. Twin of the admin console's list, which
 * has the Owner's Account column as well.
 */
defineProps<{ items: IMcpConnectionData[] }>();

defineEmits<{
  (event: 'remove', item: IMcpConnectionData): void;
}>();

const format = useFormat();
</script>

<template>
  <ul v-if="items.length" class="m-0 list-none p-0">
    <li
      v-for="item in items"
      :key="item.id"
      class="flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-white/10 py-3 first:border-t-0"
      :data-connection="item.id"
      :data-expired="isMcpConnectionExpired(item) ? '' : undefined"
    >
      <div class="min-w-0 flex-[1_1_260px]">
        <p class="m-0 flex flex-wrap items-center gap-2 text-sm font-medium">
          <span class="[overflow-wrap:anywhere]">{{ item.label }}</span>
          <!-- A client that signed in through the browser (RANCH-123): the same
               connection, said so because nobody typed its label. -->
          <span
            v-if="item.kind === 'browser'"
            class="rounded-full border px-2 py-0.5 text-[11px] font-normal text-muted-foreground"
            data-via-browser
          >
            {{ $t('signin.kind_browser') }}<template v-if="item.clientHost"> · {{ item.clientHost }}</template>
          </span>
          <span
            v-if="isMcpConnectionExpired(item)"
            class="rounded-full border px-2 py-0.5 text-[11px] font-normal text-muted-foreground"
          >
            {{ $t('connect.expired') }}
          </span>
        </p>
        <dl class="m-0 mt-1 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
          <div class="flex gap-1.5">
            <dt>{{ $t('connect.col_key') }}</dt>
            <dd class="m-0 font-mono">{{ maskedClientKey(item.prefix) }}</dd>
          </div>
          <div class="flex gap-1.5">
            <dt>{{ $t('connect.col_created') }}</dt>
            <dd class="m-0">{{ format.date(item.createdAt) }}</dd>
          </div>
          <div class="flex gap-1.5">
            <dt>{{ $t('connect.col_last_used') }}</dt>
            <dd class="m-0">
              {{ item.lastUsedAt ? format.dateTime(item.lastUsedAt) : $t('connect.never_used') }}
            </dd>
          </div>
          <div class="flex gap-1.5">
            <dt>{{ $t('connect.col_ends') }}</dt>
            <dd class="m-0">{{ format.date(item.expiresAt) }}</dd>
          </div>
        </dl>
      </div>
      <button
        type="button"
        class="inline-flex min-h-11 items-center rounded-full border px-4 text-sm font-medium text-destructive transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60"
        data-connection-remove
        @click="$emit('remove', item)"
      >
        {{ $t(isMcpConnectionExpired(item) ? 'connect.remove' : 'connect.revoke') }}
      </button>
    </li>
  </ul>

  <p v-else class="m-0 py-3 text-sm text-muted-foreground" data-connections-empty>
    {{ $t('connect.empty') }}
  </p>
</template>
