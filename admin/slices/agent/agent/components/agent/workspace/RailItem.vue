<script setup lang="ts">
import { IconPin, IconShield } from '@tabler/icons-vue';
import type { IRailEntry } from '#agent/composables/useAgentRailEntries';
import { ownerMarkText } from '#agent/utils/agentOwnership';

defineProps<{ entry: IRailEntry }>();
</script>

<template>
  <!-- Identity only: name, live status, when it was created, and the admin
       marker. No restart, no menu, no delete — a rail row picks an agent, it
       does not act on one (FR-002). -->
  <button
    type="button"
    class="flex w-full items-center gap-3 rounded-md px-2.5 py-2 text-left transition-colors hover:bg-muted"
    :class="entry.isActive && 'bg-muted'"
    :aria-current="entry.isActive ? 'true' : undefined"
  >
    <span
      class="relative flex size-9 shrink-0 items-center justify-center rounded-lg bg-linear-to-br from-primary/20 to-primary/5 text-xs font-semibold text-primary"
    >
      {{ entry.initials }}
      <AgentOwnerMark :mark="entry.mark" />
    </span>

    <span class="min-w-0 flex-1">
      <span class="flex items-center gap-1.5">
        <span
          class="truncate text-sm font-medium"
          :title="entry.name"
        >
          {{ entry.name }}
        </span>
        <!-- What the badge on the avatar means, for a reader who cannot see
             it: part of the row's name, right after the agent's (CLEAN-259). -->
        <span v-if="entry.mark" class="sr-only" data-owner-name>
          , {{ ownerMarkText(entry.mark) }}
        </span>
        <IconPin
          v-if="entry.pinned"
          class="size-3.5 shrink-0 text-primary"
          role="img"
          aria-label="Pinned"
          title="Pinned: kept at the top of your list in both consoles"
          data-pinned
        />
        <IconShield
          v-if="entry.isAdmin"
          class="size-3.5 shrink-0 text-primary"
          title="The Ranch assistant: its tools act with the Owner's standing for as long as it holds this role"
        />
      </span>

      <span class="mt-0.5 flex items-center gap-1.5 text-xs">
        <span class="relative flex size-1.5">
          <span
            v-if="entry.tone.pulse"
            class="absolute inline-flex size-full rounded-full opacity-60 motion-safe:animate-ping"
            :class="entry.tone.dot"
          />
          <span
            class="relative inline-flex size-1.5 rounded-full"
            :class="entry.tone.dot"
          />
        </span>
        <span
          class="capitalize"
          :class="entry.tone.text"
          :title="entry.statusReason ?? undefined"
        >
          {{ entry.status }}
        </span>
        <span class="text-muted-foreground/60">·</span>
        <span class="truncate text-muted-foreground">
          {{ formatDate(entry.createdAt) }}
        </span>
      </span>

      <!-- Why it is not running, where the operator scans for trouble — the
           same condition and text as the Overview card, so the row never says
           less than the open agent does. -->
      <span
        v-if="
          (entry.status === 'failed' || entry.status === 'unreachable') &&
          entry.statusReason
        "
        class="mt-0.5 block truncate text-xs text-muted-foreground"
        :title="entry.statusReason"
      >
        {{ entry.statusReason }}
      </span>

      <!-- Request limits (CLEAN-224), in words: a mark that was only a colour
           would say nothing to a reader who cannot tell it apart. The
           `data-agent-*` hooks sit on the row itself, in `Rail.vue`. -->
      <span
        v-if="entry.atLimit || entry.needsLimits || entry.tools || entry.landingDemo"
        class="mt-1 flex flex-wrap gap-1"
      >
        <!-- Tool servers (CLEAN-245), in words like the marks beside it. -->
        <span
          v-if="entry.tools"
          class="rounded-sm border border-amber-500/40 bg-amber-500/10 px-1 text-[11px] font-medium leading-4 text-amber-800 dark:text-amber-300"
          :title="entry.tools === 'limited'
            ? 'Running without some of its tool servers — open the agent to see which'
            : 'Just started and still reaching some of its tool servers'"
          :data-tool-state="entry.tools"
        >
          {{ entry.tools === 'limited' ? 'limited tools' : 'connecting tools' }}
        </span>
        <span
          v-if="entry.atLimit"
          class="rounded-sm border border-rose-500/40 bg-rose-500/10 px-1 text-[11px] font-medium leading-4 text-rose-700 dark:text-rose-400"
          title="A request limit is full: visitors are being asked to wait"
        >
          at limit
        </span>
        <span
          v-if="entry.needsLimits"
          class="rounded-sm border border-amber-500/40 bg-amber-500/10 px-1 text-[11px] font-medium leading-4 text-amber-800 dark:text-amber-300"
          title="Public with no request limits — set them in the Request limit block on Overview"
        >
          public without limits
        </span>
        <span
          v-if="entry.landingDemo"
          class="rounded-sm border border-primary/30 bg-primary/10 px-1 text-[11px] font-medium leading-4 text-primary"
          title="The agent the landing page shows in its demo panel — chosen in the Access block on Overview"
          data-landing-demo
        >
          landing demo
        </span>
      </span>
    </span>
  </button>
</template>
