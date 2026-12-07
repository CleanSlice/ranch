<script setup lang="ts">
import { partState } from '#common/utils/partState';

const store = useKnowledgeStore();
// Not waited for (RANCH-40). The page chooses between the setup wizard and
// the list on the strength of this answer, so until it is known the page
// shows a placeholder, never the wizard for an install that is set up; and
// when the answer did not arrive it says so, with a way to ask again.
const { status, refresh } = useAsyncData('knowledges-status', () => store.fetchStatus(), {
  lazy: true,
});
const part = computed(() =>
  partState({ status: status.value, hasContent: store.statusChecked }),
);

const allReady = computed(
  () =>
    store.enabled &&
    store.setup.hasChatCredential &&
    store.setup.hasEmbeddingCredential &&
    store.setup.hasUrl &&
    store.setup.hasBucket &&
    store.setup.hasCredentialsSelected &&
    store.setup.isHealthy,
);
</script>

<template>
  <div class="flex flex-col gap-6" :data-load-state="part.state">
    <div v-if="part.state === 'loading'" class="flex flex-col gap-3">
      <Skeleton class="h-8 w-48" />
      <Skeleton class="h-64 w-full rounded-lg" />
    </div>
    <LoadingFailed
      v-else-if="part.state === 'failed'"
      what="The knowledge service's status"
      @retry="refresh()"
    />
    <KnowledgeSetupWizard
      v-else-if="!allReady"
      :setup="store.setup"
      :enabled="store.enabled"
    />
    <KnowledgeListProvider v-else />
  </div>
</template>
