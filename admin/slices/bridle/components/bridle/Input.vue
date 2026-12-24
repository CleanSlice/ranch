<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { Textarea } from '#theme/components/ui/textarea'
import { Button } from '#theme/components/ui/button'
import { AlertCircle, Paperclip, Send } from 'lucide-vue-next'
import { bridleKey, useBridleStore } from '../../stores/bridle'
import AttachmentChip from './AttachmentChip.vue'
import ToolCatalogSheet from '#toolCatalog/components/toolCatalog/Sheet.vue'
import { useToolCatalogStore } from '#toolCatalog/stores/toolCatalog'
import {
  hasPlaceholder,
  insertTemplate,
} from '#toolCatalog/utils/insertTemplate'
import { QUEUE_MAX } from '../../utils/queue'
import {
  FILE_PICKER_ACCEPT,
  MAX_ATTACHMENTS_PER_MESSAGE,
} from '../../utils/attachment'
import {
  sharedSessionDraft,
  sharedSessionFromQuery,
  withLinkDraft,
  withoutSharedSession,
} from '../../utils/draftLink'

const props = withDefaults(defineProps<{
  apiUrl: string
  agentId: string
  channel?: string
  placeholder?: string
  disabled?: boolean
  // One bordered box (specs/017): the textarea on top, a toolbar row under
  // it with attach + the host's `tools` slot on the left and send on the
  // right. The card layout keeps the flat attach / field / send row.
  boxed?: boolean
  // False when the viewer may not manage this agent (CLEAN-232); handed on
  // to the Tools panel, which then leaves out its restart button.
  manageable?: boolean
  // What Send does (CLEAN-245). The host answers with what became of the
  // message: `full` (three already wait) and `ignored` leave the text where
  // it is; anything else means it is on its way, or waiting, and the box
  // clears.
  submit: (text: string) => Promise<'sent' | 'queued' | 'full' | 'ignored'>
}>(), { manageable: true })

const store = useBridleStore()

// The composer stages files into ITS conversation — staged files were global
// once, and showed up in every chat that was open.
const conversationKey = computed(() => bridleKey(props.agentId, props.channel))
const staged = computed(() => store.conversations[conversationKey.value]?.staged ?? [])
const attachmentError = computed(
  () => store.conversations[conversationKey.value]?.attachmentError ?? null,
)

// What was typed here and not sent is the conversation's, not this
// component's (CLEAN-285): the composer is mounted again for every agent, and
// a file dragged over it takes it off the screen. The store keeps the text,
// and the browser under it, so it is there when the composer comes back.
const input = ref(store.loadComposing(conversationKey.value))
watch(input, text => store.setComposing(conversationKey.value, text))
// One composer may be handed another conversation without being mounted
// again: the text stays with the conversation it was typed for.
watch(conversationKey, (key, before) => {
  store.flushComposing(before)
  input.value = store.loadComposing(key)
})
// A new chat does not mount the composer again here; the store says when the
// conversation started over, and the box empties with it.
watch(
  () => store.composingResets[conversationKey.value],
  () => {
    input.value = ''
  },
)
onBeforeUnmount(() => store.flushComposing(conversationKey.value))
const textareaRef = ref<InstanceType<typeof Textarea> | null>(null)
const fileInputRef = ref<HTMLInputElement | null>(null)

const atLimit = computed(() => staged.value.length >= MAX_ATTACHMENTS_PER_MESSAGE)
const canAttach = computed(() => !props.disabled && !atLimit.value)

/**
 * Sending is allowed with text OR at least one ready attachment, and blocked
 * while anything is still uploading or has failed — an incomplete message
 * would reach the agent missing exactly the file it was about.
 */
const canSend = computed(() => {
  if (props.disabled) return false
  if (store.isUploadingAttachment(conversationKey.value) || store.hasFailedAttachment(conversationKey.value)) return false
  return input.value.trim().length > 0 || store.readyAttachments(conversationKey.value).length > 0
})

const attachTitle = computed(() =>
  atLimit.value
    ? `You can attach up to ${MAX_ATTACHMENTS_PER_MESSAGE} files`
    : 'Attach a file',
)

// ─── Queue (CLEAN-245) ───────────────────────────────────────────────────
const queueLength = computed(() => store.getQueue(conversationKey.value).length)
// Send was pressed with three already waiting. The line goes as soon as it
// stops being true: a row was removed, or the agent took one.
const refusedAsFull = ref(false)
const queueFull = computed(() => refusedAsFull.value && queueLength.value >= QUEUE_MAX)
watch(queueLength, (n) => {
  if (n < QUEUE_MAX) refusedAsFull.value = false
})

const handleSend = async () => {
  if (!canSend.value) return
  const text = input.value
  const result = await props.submit(text)
  refusedAsFull.value = result === 'full'
  // Only what was submitted is cleared: typing went on while it was sent.
  if ((result === 'sent' || result === 'queued') && input.value === text) {
    // At once, not when the typing pause runs out: a tab closed right after
    // Send must not bring the sent text back as a draft.
    store.clearComposing(conversationKey.value)
    input.value = ''
  }
  textareaRef.value?.$el?.focus()
}

// A queued message taken back for editing replaces what is in the composer.
// With something already there the person is asked first — inline, under the
// box, where the answer is one key away.
const pendingEdit = ref<string | null>(null)

function takeBack(id: string) {
  pendingEdit.value = null
  const text = store.editQueued(conversationKey.value, id)
  if (text === null) return
  input.value = text
  void nextTick(() => {
    const el = textareaEl()
    if (!el) return
    el.focus()
    el.setSelectionRange(el.value.length, el.value.length)
  })
}

function requestEdit(id: string) {
  if (input.value.trim() || staged.value.length) pendingEdit.value = id
  else takeBack(id)
}

// The row may leave the queue while the question stands (sent, or removed in
// another tab): then there is nothing left to ask about.
watch(
  () => store.getQueue(conversationKey.value).some(e => e.id === pendingEdit.value),
  (stillQueued) => {
    if (!stillQueued) pendingEdit.value = null
  },
)

// A host that offers starter requests (the Rancher's first screen, RANCH-31)
// puts one into the box and stops there: the person reads what they are
// about to ask, and sends it themselves.
// Another pick replaces it; what they typed themselves stays (RANCH-108).
let filled = ''
function fill(text: string) {
  input.value = input.value === filled ? text : withLinkDraft(input.value, text)
  filled = input.value
  void nextTick(() => textareaEl()?.focus())
}

defineExpose({ requestEdit, fill })

// ─── Tools panel (CLEAN-109) ─────────────────────────────────────────────
// The sheet lives here, not in the Provider, because the draft does: picking
// a tool must write into `input` and move the caret, and nothing else owns
// those. The button that opens it sits in the page header (ToolCatalogButton)
// and talks to the composer through the store. A template is a starter, not
// a form — it lands at the caret and the person keeps typing.
const toolCatalog = useToolCatalogStore()
const toolsOpen = computed({
  get: () => toolCatalog.sheetOpenFor === props.agentId,
  set: (open: boolean) => {
    if (open) toolCatalog.openSheet(props.agentId)
    else if (toolCatalog.sheetOpenFor === props.agentId) toolCatalog.closeSheet()
  },
})

const textareaEl = (): HTMLTextAreaElement | null => {
  const el = textareaRef.value?.$el as HTMLTextAreaElement | undefined
  return el && typeof el.setSelectionRange === 'function' ? el : null
}

const onPickTemplate = (template: string) => {
  const el = textareaEl()
  const cursor = el?.selectionStart ?? input.value.length
  const insertion = insertTemplate(input.value, cursor, template)
  input.value = insertion.text
  toolsOpen.value = false
  void nextTick(() => {
    const target = textareaEl()
    if (!target) return
    target.focus()
    target.setSelectionRange(insertion.selectionStart, insertion.selectionEnd)
  })
}

// A link may say a session was just shared with this agent (CLEAN-243): the
// Ranch Cookies extension opens the chat that way after handing it a site's
// cookies. The message is this console's own, from the checked profile and
// site; it goes in the box, caret at the end, and never sends itself. The
// address loses the two so a reload does not put it back.
const route = useRoute()
const router = useRouter()
onMounted(() => {
  const shared = sharedSessionFromQuery(route.query)
  if (shared === null) return
  input.value = withLinkDraft(input.value, sharedSessionDraft(shared))
  void router.replace({ query: withoutSharedSession(route.query) })
  void nextTick(() => {
    const el = textareaEl()
    if (!el) return
    el.focus()
    el.setSelectionRange(el.value.length, el.value.length)
  })
})

// A «…» left in the draft is allowed — the agent will ask — but it is shown,
// so nobody sends "Restart the agent «name»" by accident.
const draftHasPlaceholder = computed(() => hasPlaceholder(input.value))

const handleKeydown = (e: KeyboardEvent) => {
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault()
    handleSend()
  }
}

const openPicker = () => {
  if (!canAttach.value) return
  fileInputRef.value?.click()
}

const onFilesPicked = (event: Event) => {
  const el = event.target as HTMLInputElement
  if (el.files?.length) {
    store.stageFiles(conversationKey.value, props.apiUrl, el.files)
  }
  // Reset so picking the same file twice in a row still fires `change`.
  el.value = ''
}

/**
 * Pasting a screenshot should behave like any other attachment. Only files are
 * intercepted — pasting text stays plain text, which is what people expect.
 */
const onPaste = (event: ClipboardEvent) => {
  if (!canAttach.value) return
  const files = Array.from(event.clipboardData?.files ?? [])
  if (!files.length) return
  event.preventDefault()
  store.stageFiles(conversationKey.value, props.apiUrl, files)
}
</script>

<template>
  <div
    class="flex w-full flex-col gap-1.5"
    :class="boxed && 'rounded-xl border bg-card px-3 pt-2.5 pb-2 shadow-sm focus-within:border-ring/60'"
  >
    <!-- Staged files above the composer so it still reads as one block -->
    <div v-if="staged.length" class="flex flex-wrap gap-1.5">
      <AttachmentChip
        v-for="attachment in staged"
        :key="attachment.localId"
        :attachment="attachment"
        @remove="store.removeStaged(conversationKey, $event)"
        @retry="store.retryStaged(conversationKey, apiUrl, $event)"
      />
    </div>

    <input
      ref="fileInputRef"
      type="file"
      multiple
      class="hidden"
      :accept="FILE_PICKER_ACCEPT"
      @change="onFilesPicked"
    >

    <ToolCatalogSheet
      v-model:open="toolsOpen"
      :agent-id="agentId"
      :manageable="manageable"
      @pick="onPickTemplate"
    />

    <!-- Boxed: field on top, toolbar under it, all inside one border. -->
    <template v-if="boxed">
      <Textarea
        ref="textareaRef"
        v-model="input"
        :placeholder="placeholder"
        :disabled="disabled"
        class="min-h-10 max-h-40 resize-none border-0 bg-transparent px-1 py-1.5 shadow-none focus-visible:ring-0 dark:bg-transparent"
        :class="draftHasPlaceholder ? 'ring-1 ring-amber-500/50' : ''"
        :title="draftHasPlaceholder ? 'Fill in the «…» placeholders, or send as is and the agent will ask.' : undefined"
        :rows="1"
        @keydown="handleKeydown"
        @paste="onPaste"
      />
      <div class="flex items-center gap-2">
        <button
          type="button"
          :disabled="!canAttach"
          :aria-label="attachTitle"
          :title="attachTitle"
          class="flex h-7 shrink-0 cursor-pointer items-center gap-1 rounded-md px-1.5 text-xs text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:cursor-not-allowed disabled:opacity-50"
          @click="openPicker"
        >
          <Paperclip class="h-4 w-4" />
          <span v-if="staged.length" class="tabular-nums">{{ staged.length }}</span>
        </button>
        <slot name="tools" />
        <div class="flex-1" />
        <slot name="status" />
        <Button
          size="icon"
          :disabled="!canSend"
          aria-label="Send"
          class="size-8 shrink-0 rounded-full"
          @click="handleSend"
        >
          <Send class="h-4 w-4" />
        </Button>
      </div>
    </template>

    <div v-else class="flex w-full items-end gap-2">
      <button
        type="button"
        :disabled="!canAttach"
        :aria-label="attachTitle"
        :title="attachTitle"
        class="flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-lg border border-input bg-transparent text-muted-foreground transition-colors hover:text-foreground disabled:cursor-not-allowed disabled:opacity-50"
        @click="openPicker"
      >
        <Paperclip class="h-4 w-4" />
      </button>

      <Textarea
        ref="textareaRef"
        v-model="input"
        :placeholder="placeholder"
        :disabled="disabled"
        class="min-h-[40px] max-h-[120px] resize-none"
        :class="draftHasPlaceholder ? 'ring-1 ring-amber-500/50' : ''"
        :title="draftHasPlaceholder ? 'Fill in the «…» placeholders, or send as is and the agent will ask.' : undefined"
        :rows="1"
        @keydown="handleKeydown"
        @paste="onPaste"
      />

      <Button
        size="icon"
        :disabled="!canSend"
        aria-label="Send"
        class="shrink-0 rounded-lg"
        @click="handleSend"
      >
        <Send class="h-4 w-4" />
      </Button>
    </div>

    <p
      v-if="queueFull"
      class="text-[11px] text-muted-foreground"
      role="status"
      aria-live="polite"
      data-queue-full
    >
      Three messages are already waiting. Remove one or wait for the agent.
    </p>

    <p
      v-if="pendingEdit"
      class="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-muted-foreground"
      role="alert"
      data-queue-replace
    >
      <span>Replace what you are writing with the queued message?</span>
      <button
        type="button"
        class="cursor-pointer font-medium text-foreground underline underline-offset-2 hover:no-underline"
        data-queue-replace-confirm
        @click="takeBack(pendingEdit)"
      >
        Replace
      </button>
      <button
        type="button"
        class="cursor-pointer underline underline-offset-2 hover:no-underline"
        data-queue-replace-cancel
        @click="pendingEdit = null"
      >
        Cancel
      </button>
    </p>

    <!-- Rejections are announced, not just coloured: a screen reader user gets
         no signal from a red line. -->
    <p
      v-if="attachmentError"
      class="flex items-start gap-1.5 text-[11px] text-destructive"
      role="status"
      aria-live="polite"
    >
      <AlertCircle class="mt-px h-3 w-3 shrink-0" />
      <span>{{ attachmentError }}</span>
      <button
        type="button"
        class="ml-1 cursor-pointer underline underline-offset-2 hover:no-underline"
        @click="store.dismissAttachmentError(conversationKey)"
      >
        Dismiss
      </button>
    </p>
  </div>
</template>
