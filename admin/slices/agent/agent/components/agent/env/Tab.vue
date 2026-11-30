<script setup lang="ts">
import { IconLock } from '@tabler/icons-vue';
import {
  RUNTIME_SERVERS_ENV,
  decodeRuntimeServers,
} from '#agent/utils/agentEnv';

const props = defineProps<{ agentId: string }>();

const agentStore = useAgentStore();

// Env preview comes from the API (GET /agents/:id/env), which builds it with
// the SAME code as the real pod manifest — so this panel can never drift from
// what the pod actually receives. A secret's value is withheld there for
// everybody, the Owner included (CLEAN-275): the entry says `withheld` and
// carries no value, so there is nothing here to mask or reveal.
// MCP_SERVERS_B64 comes without the servers' credentials.
const { data: envVars, pending } = useAsyncData(
  `admin-agent-env-${props.agentId}`,
  () => agentStore.fetchEnv(props.agentId),
  { lazy: true, default: () => [] },
);

const runtimeServers = computed(() =>
  decodeRuntimeServers(
    envVars.value?.find((e) => e.name === RUNTIME_SERVERS_ENV)?.value ?? null,
  ),
);
</script>

<template>
  <Card>
    <CardHeader>
      <CardTitle>Environment</CardTitle>
      <CardDescription>
        Env vars injected into the pod at submit time. <code>LLM_*</code>
        comes from the credential assigned to this agent (manage in
        <NuxtLink to="/llms" class="underline">LLMs</NuxtLink>);
        integration values from
        <NuxtLink to="/settings" class="underline">Settings</NuxtLink>.
        Secrets are withheld: the pod receives them, nobody reads them back.
        Restart the agent to apply changes.
      </CardDescription>
    </CardHeader>
    <CardContent>
      <div v-if="pending" class="grid grid-cols-1 gap-x-6 gap-y-3 sm:grid-cols-[auto_minmax(0,1fr)]">
        <template v-for="i in 8" :key="i">
          <Skeleton class="h-3 w-32" />
          <Skeleton class="h-3 w-full max-w-md" />
        </template>
      </div>
      <dl v-else class="grid grid-cols-1 gap-x-6 gap-y-3 sm:grid-cols-[auto_minmax(0,1fr)]">
        <template v-for="env in envVars" :key="env.name">
          <dt class="font-mono text-xs text-muted-foreground">{{ env.name }}</dt>
          <dd class="min-w-0 break-all font-mono text-xs" :data-env-name="env.name">
            <span
              v-if="env.withheld"
              class="inline-flex items-center gap-1 font-sans italic text-muted-foreground"
              data-env-withheld
            >
              <IconLock class="size-3.5 shrink-0" aria-hidden="true" />
              Withheld
            </span>
            <template v-else-if="!env.value">
              <span class="italic text-muted-foreground">not set</span>
            </template>
            <template v-else-if="env.name === RUNTIME_SERVERS_ENV && runtimeServers">
              <ul class="flex flex-col gap-1 font-sans" data-env-servers>
                <li
                  v-for="(server, i) in runtimeServers"
                  :key="`${server.name}-${i}`"
                  class="flex flex-wrap items-center gap-x-2"
                >
                  <span class="font-medium">{{ server.name }}</span>
                  <span class="font-mono text-muted-foreground">{{ server.url }}</span>
                  <span class="text-muted-foreground">·</span>
                  <span v-if="server.authType === 'none'" class="text-muted-foreground">
                    no credential
                  </span>
                  <span
                    v-else
                    class="text-muted-foreground"
                    :data-secret-state="server.authValueSet ? 'set' : 'unset'"
                  >
                    {{ server.authType }} · {{ server.authValueSet ? 'credential set' : 'none' }}
                  </span>
                </li>
                <li v-if="runtimeServers.length === 0" class="italic text-muted-foreground">
                  no servers
                </li>
              </ul>
            </template>
            <template v-else>
              {{ env.value }}
            </template>
          </dd>
        </template>
      </dl>
    </CardContent>
  </Card>
</template>
