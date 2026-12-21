<script setup lang="ts">
/**
 * Promote to the Ranch assistant (RANCH-79): the Owner is shown what the
 * agent is built from and says yes to that list. The list is read when the
 * dialog opens and its fingerprint goes back with the promotion; the API
 * refuses a list that changed in between, and the dialog reads it again.
 */
import {
  DialogContent,
  DialogDescription,
  DialogOverlay,
  DialogPortal,
  DialogRoot,
  DialogTitle,
} from 'reka-ui'
import { IconLoader2 } from '@tabler/icons-vue'
import { Button } from '#theme/components/ui/button'
import type { IAgentBuiltFrom } from '#agent/domain/agent.types'
import { formatBytes } from '#agent/utils/agentFormat'

const props = defineProps<{ agentId: string; agentName: string }>()
const emit = defineEmits<{ promoted: [] }>()
const isOpen = defineModel<boolean>('open', { default: false })

const agentStore = useAgentStore()

const built = ref<IAgentBuiltFrom | null>(null)
const loading = ref(false)
const busy = ref(false)
const error = ref<string | null>(null)

async function load() {
  loading.value = true
  try {
    built.value = await agentStore.fetchBuiltFrom(props.agentId)
  } catch (err) {
    built.value = null
    error.value = (err as Error).message || 'The list could not be read.'
  } finally {
    loading.value = false
  }
}

watch(isOpen, (open) => {
  if (!open) return
  built.value = null
  error.value = null
  void load()
})

async function promote() {
  const shown = built.value
  if (!shown || busy.value) return
  busy.value = true
  error.value = null
  try {
    await agentStore.promoteAdmin(props.agentId, shown.fingerprint)
    isOpen.value = false
    emit('promoted')
  } catch (err) {
    // Refused, most likely because the build changed since it was read: the
    // API's sentence says so. Show the list as it is now, to be read again.
    error.value = (err as Error).message || 'Promote failed'
    await load()
  } finally {
    busy.value = false
  }
}

const stateText = computed(() =>
  (built.value?.workspace.state ?? [])
    .map((s) => `${s.folder}/ ${s.files}`)
    .join(' · '),
)
</script>

<template>
  <DialogRoot v-model:open="isOpen">
    <DialogPortal>
      <DialogOverlay class="fixed inset-0 z-50 bg-black/80" />
      <DialogContent
        class="fixed top-1/2 left-1/2 z-50 flex max-h-[90dvh] w-[calc(100%-1.5rem)] max-w-xl -translate-x-1/2 -translate-y-1/2 flex-col gap-4 rounded-lg border bg-background p-5 shadow-lg sm:p-6"
        data-promote-dialog
      >
        <div class="flex flex-col gap-1">
          <DialogTitle class="text-lg font-semibold">
            Make “{{ agentName }}” the Ranch assistant
          </DialogTitle>
          <DialogDescription class="text-sm text-muted-foreground">
            The assistant acts with your standing as the Owner. This is what
            the agent is built from; others may have written parts of it.
            From the moment you promote it, only you can change any of this.
          </DialogDescription>
        </div>

        <p v-if="error" class="text-sm text-destructive" role="alert" data-promote-error>
          {{ error }}
        </p>

        <div
          v-if="loading && !built"
          class="flex items-center gap-2 text-sm text-muted-foreground"
          data-promote-loading
        >
          <IconLoader2 class="size-4 animate-spin motion-reduce:animate-none" />
          Reading what it is built from…
        </div>

        <dl
          v-else-if="built"
          class="grid min-h-0 gap-3 overflow-y-auto text-[13px]"
          data-promote-list
        >
          <div>
            <dt class="font-medium">Template</dt>
            <dd class="break-words text-muted-foreground">
              <template v-if="built.template.name">
                {{ built.template.name }} · {{ built.template.files }} files ·
                <span class="font-mono break-all">{{ built.template.image }}</span>
              </template>
              <template v-else>
                <span class="font-mono">{{ built.template.id }}</span> is gone:
                the agent cannot start without it.
              </template>
            </dd>
          </div>
          <div>
            <dt class="font-medium">Skills ({{ built.skills.length }})</dt>
            <dd class="break-words text-muted-foreground">
              {{ built.skills.map((s) => s.name).join(', ') || 'none' }}
            </dd>
          </div>
          <div>
            <dt class="font-medium">Tool servers ({{ built.toolServers.length }})</dt>
            <dd class="text-muted-foreground">
              <ul class="grid gap-0.5">
                <li v-for="server in built.toolServers" :key="server.id" class="break-words">
                  {{ server.name }}
                  <span class="font-mono break-all">{{ server.url }}</span>
                  · {{ server.hasCredential ? 'credential stored' : 'no credential' }}
                  <template v-if="!server.enabled"> · off</template>
                </li>
              </ul>
            </dd>
          </div>
          <div>
            <dt class="font-medium">Model credential</dt>
            <dd class="break-words text-muted-foreground">
              <template v-if="built.model">
                {{ built.model.label ?? built.model.id }}
                <template v-if="built.model.model"> · {{ built.model.provider }} {{ built.model.model }}</template>
              </template>
              <template v-else>none of its own</template>
            </dd>
          </div>
          <div>
            <dt class="font-medium">Knowledge bases ({{ built.knowledge.length }})</dt>
            <dd class="break-words text-muted-foreground">
              {{ built.knowledge.map((k) => k.name).join(', ') || 'none' }}
            </dd>
          </div>
          <div>
            <dt class="font-medium">Secrets ({{ built.secrets.length }})</dt>
            <dd class="font-mono break-all text-muted-foreground">
              {{ built.secrets.join(', ') || 'none' }}
            </dd>
          </div>
          <div>
            <dt class="font-medium">Channels</dt>
            <dd class="break-words text-muted-foreground">
              {{ built.channels.map((c) => (c.name ? `${c.type} (${c.name})` : c.type)).join(', ') || 'none' }}
            </dd>
          </div>
          <div>
            <dt class="font-medium">
              Files it keeps over its template ({{ built.workspace.keptTotal }})
            </dt>
            <dd class="text-muted-foreground">
              <ul v-if="built.workspace.kept.length" class="grid gap-0.5 font-mono text-xs">
                <li v-for="file in built.workspace.kept" :key="file.path" class="break-all">
                  {{ file.path }} · {{ formatBytes(file.size) }}
                </li>
              </ul>
              <template v-else>none</template>
              <p v-if="built.workspace.keptTotal > built.workspace.kept.length" class="mt-1">
                and {{ built.workspace.keptTotal - built.workspace.kept.length }} more. Read them in Files.
              </p>
            </dd>
          </div>
          <div>
            <dt class="font-medium">
              Written into its memory and working folders through Ranch ({{ built.workspace.writtenTotal }})
            </dt>
            <dd class="text-muted-foreground">
              <ul v-if="built.workspace.written.length" class="grid gap-0.5 font-mono text-xs" data-promote-written>
                <li v-for="file in built.workspace.written" :key="file.path" class="break-all">
                  {{ file.path }} · {{ formatBytes(file.size) }}
                </li>
              </ul>
              <template v-else>none</template>
              <p v-if="built.workspace.writtenTotal > built.workspace.written.length" class="mt-1">
                and {{ built.workspace.writtenTotal - built.workspace.written.length }} more. Read them in Files.
              </p>
              <p v-if="stateText" class="mt-1" data-promote-state>
                Not shown: the files the agent wrote there itself while it
                was an ordinary agent ({{ stateText }}). Anyone who could
                talk to it could have shaped them, and they come along as
                they are.
              </p>
            </dd>
          </div>
        </dl>

        <p class="text-xs text-muted-foreground">
          Promoting restarts this agent, and the current assistant as an
          ordinary agent.
        </p>

        <div class="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button variant="outline" :disabled="busy" @click="isOpen = false">Cancel</Button>
          <Button :disabled="busy || loading || !built" data-promote-confirm @click="promote">
            {{ busy ? 'Promoting…' : 'Promote' }}
          </Button>
        </div>
      </DialogContent>
    </DialogPortal>
  </DialogRoot>
</template>
