<script setup lang="ts">
import { isMcpConnectionExpired } from '#mcpConnection/domain';

/**
 * "Your clients" (RANCH-121): how many MCP clients act as this person, and
 * the way to the page that connects one. The count is the store's rows that
 * have not expired, and it is shown only once the list has been read: no
 * number is better than a zero that is a guess.
 */
const store = useMcpConnectionStore();
const { mine, serverUrl } = storeToRefs(store);

// Not waited for (docs/state.md): the card is drawn at once and the count
// arrives behind it. The address comes with the list, so having it says the
// list has been read.
useAsyncData('mcp-connections', () => store.fetchMine().then(() => true), {
  lazy: true,
});

const connected = computed(
  () => mine.value.filter((connection) => !isMcpConnectionExpired(connection)).length,
);
</script>

<template>
  <!-- The anchor the agents column's Connect a client leads to (RANCH-137). -->
  <section
    id="profile-clients"
    class="profile-clients flex flex-wrap items-center gap-x-4 gap-y-3"
    aria-labelledby="profile-clients-title"
    data-profile-clients
  >
    <div class="min-w-0 flex-[1_1_220px]">
      <h2 id="profile-clients-title" class="m-0 text-sm font-medium">
        {{ $t('profile.clients_title') }}
      </h2>
      <p
        v-if="serverUrl !== null"
        class="m-0 mt-1 text-sm"
        data-clients-count
      >
        {{ $t('profile.clients_count', { count: connected }, connected) }}
      </p>
      <p class="m-0 mt-1 text-xs text-muted-foreground">
        {{ $t('profile.clients_body') }}
      </p>
    </div>
    <NuxtLinkLocale
      to="/profile/connect"
      class="inline-flex min-h-11 items-center rounded-full border px-5 text-sm font-medium transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60"
      data-to-connect
    >
      {{ $t('profile.clients_open') }}
    </NuxtLinkLocale>
  </section>
</template>

<style scoped>
.profile-clients {
  border: 1px solid rgba(255, 255, 255, 0.1);
  border-radius: 18px;
  background: rgba(22, 17, 28, 0.72);
  padding: 14px 18px 14px 26px;
}
@media (max-width: 479px) {
  .profile-clients {
    padding-inline: 18px;
  }
}
</style>
