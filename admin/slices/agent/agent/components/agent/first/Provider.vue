<script setup lang="ts">
import { useAgentCreate } from '#agent/composables/useAgentCreate';

// What an Agents page with no agents shows (RANCH-31): the form for the first
// one, in its short layout. A name is the only thing to type; the template is
// picked from cards, the model is already chosen, and the rest is folded.
// The same form, loads and submit as /agents/create (`useAgentCreate`).
const create = useAgentCreate('agent-first');
const {
  pending,
  templates,
  knowledges,
  llms,
  knowledgeServiceEnabled,
  defaultLlmId,
  notices,
  submitting,
  errorMessage,
} = create;
await create.ready;
</script>

<template>
  <div class="mx-auto flex w-full max-w-2xl flex-col gap-6" data-first-agent>
    <div>
      <h1 class="text-2xl font-semibold">Create your first agent</h1>
      <p class="mt-1 text-sm text-muted-foreground">
        Give it a name and pick what it starts from. It becomes a workspace:
        chat on the left, settings on the right.
      </p>
    </div>

    <div v-if="pending" class="flex flex-col gap-3">
      <Skeleton class="h-40 w-full rounded-lg" />
      <Skeleton class="h-32 w-full rounded-lg" />
    </div>

    <AgentItemForm
      v-else
      variant="first"
      :templates="templates ?? []"
      :llms="llms"
      :knowledges="knowledges ?? []"
      :knowledge-service-enabled="knowledgeServiceEnabled"
      :default-llm-id="defaultLlmId"
      :notices="notices"
      :error-message="errorMessage"
      :submitting="submitting"
      submit-label="Create agent"
      @submit="create.submit"
    />
  </div>
</template>
