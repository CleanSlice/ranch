<script setup lang="ts">
import {
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogOverlay,
  DialogPortal,
  DialogRoot,
  DialogTitle,
} from 'reka-ui';
import {
  IDENTITY_FILE_NAMES,
  type IAgentData,
  type IIdentityFile,
  type IdentityFileName,
} from '#agent/domain';

/**
 * The Personality of an agent the person manages (RANCH-71): its character
 * (SOUL.md), what it knows about them (USER.md) and its routine
 * (HEARTBEAT.md), and nothing else of it. Open while `agent` is set.
 *
 * The text is the API's view: an administrator's admin-only notes are not in
 * it and a save keeps them. What changed is saved file by file, each against
 * the version that was read, so an edit made elsewhere meanwhile is not
 * overwritten: the person is told and may reload. The agent reads the files
 * when it starts, so a save offers the restart too.
 */
const props = defineProps<{
  agent: IAgentData | null;
  /** The file to open on: the one that was being read (RANCH-137). */
  file?: IdentityFileName;
}>();
const emit = defineEmits<{ close: [] }>();

const agentStore = useAgentStore();
const format = useFormat();

// Copy decided in script travels as a key (docs/i18n.md).
const TAB_KEYS: Record<IdentityFileName, { title: string; hint: string }> = {
  'SOUL.md': { title: 'identity.soul', hint: 'identity.soul_hint' },
  'USER.md': { title: 'identity.user', hint: 'identity.user_hint' },
  'HEARTBEAT.md': { title: 'identity.heartbeat', hint: 'identity.heartbeat_hint' },
};

const active = ref<IdentityFileName>('SOUL.md');
const drafts = ref<Partial<Record<IdentityFileName, string>>>({});
const loading = ref(false);
const busy = ref<'save' | 'restart' | null>(null);
const failed = ref<{ key: string; message: string } | null>(null);
const savedKey = ref<string | null>(null);

const files = computed<IIdentityFile[]>(() =>
  props.agent ? (agentStore.identityFor(props.agent.id) ?? []) : [],
);
const fileOf = (name: IdentityFileName) => files.value.find((f) => f.name === name);
const textOf = (name: IdentityFileName) => drafts.value[name] ?? fileOf(name)?.content ?? '';
const changed = (name: IdentityFileName) =>
  drafts.value[name] !== undefined && drafts.value[name] !== (fileOf(name)?.content ?? '');
const dirty = computed(() => IDENTITY_FILE_NAMES.filter(changed));

/** Room left for the person's text, when the file has a limit. */
const room = computed(() => {
  const file = fileOf(active.value);
  if (!file || file.limit === null) return null;
  const separator = file.reserved > 0 ? 2 : 0;
  return file.limit - file.reserved - separator - textOf(active.value).trim().length;
});

async function load() {
  if (!props.agent) return;
  loading.value = true;
  failed.value = null;
  try {
    await agentStore.loadIdentity(props.agent.id);
    drafts.value = {};
  } catch (err) {
    failed.value = { key: 'identity.load_failed', message: (err as Error).message || '' };
  } finally {
    loading.value = false;
  }
}

watch(
  () => props.agent?.id,
  (id) => {
    active.value = props.file ?? 'SOUL.md';
    drafts.value = {};
    failed.value = null;
    savedKey.value = null;
    if (id) void load();
  },
  { immediate: true },
);

function onInput(event: Event) {
  savedKey.value = null;
  drafts.value = { ...drafts.value, [active.value]: (event.target as HTMLTextAreaElement).value };
}

async function save(andRestart: boolean) {
  const agent = props.agent;
  if (!agent || busy.value || (dirty.value.length === 0 && !andRestart)) return;
  busy.value = andRestart ? 'restart' : 'save';
  failed.value = null;
  savedKey.value = null;
  try {
    for (const name of dirty.value) {
      try {
        await agentStore.saveIdentity(agent.id, name, textOf(name), fileOf(name)?.updatedAt ?? null);
      } catch (err) {
        active.value = name;
        const status = (err as { response?: { status?: number } }).response?.status;
        failed.value =
          status === 412
            ? { key: 'identity.changed_elsewhere', message: '' }
            : { key: 'identity.save_failed', message: (err as Error).message || '' };
        return;
      }
      const { [name]: _saved, ...rest } = drafts.value;
      drafts.value = rest;
    }
    if (andRestart) {
      try {
        await agentStore.restart(agent.id);
      } catch (err) {
        failed.value = { key: 'identity.restart_failed', message: (err as Error).message || '' };
        return;
      }
      savedKey.value = 'identity.saved_restarting';
    } else {
      savedKey.value = 'identity.saved';
    }
  } finally {
    busy.value = null;
  }
}

function onOpenChange(open: boolean) {
  if (!open && !busy.value) emit('close');
}
</script>

<template>
  <DialogRoot :open="!!agent" @update:open="onOpenChange">
    <DialogPortal>
      <DialogOverlay class="fixed inset-0 z-50 bg-[rgba(9,6,12,0.6)]" />
      <!-- A panel on the right, the whole height of the window (RANCH-137):
           these are files, and the room goes to the text. -->
      <DialogContent
        class="identity-panel fixed inset-y-2 right-2 z-50 flex w-[min(760px,calc(100vw-16px))] flex-col overflow-hidden rounded-[18px] border border-white/12 bg-[#1b1421] text-foreground shadow-[-24px_0_70px_rgba(0,0,0,0.45)] outline-none"
        data-identity-editor
      >
        <div class="flex shrink-0 items-start gap-3 pl-[22px] pr-3.5 pt-4">
          <div class="min-w-0 flex-1">
            <DialogTitle class="truncate text-[19px] font-semibold leading-snug">
              {{ $t('identity.title', { name: agent?.name ?? '' }) }}
            </DialogTitle>
            <DialogDescription class="mt-0.5 text-[13.5px] text-muted-foreground">
              {{ $t('identity.applies_on_start') }}
            </DialogDescription>
          </div>
          <DialogClose
            class="grid h-10 w-10 shrink-0 place-items-center rounded-[11px] text-[#cfc5d3] transition hover:bg-white/[0.07]"
            :aria-label="$t('identity.close')"
          >
            <Icon name="x" :size="18" />
          </DialogClose>
        </div>

        <div role="tablist" class="flex shrink-0 flex-wrap gap-1.5 px-[22px] pt-4" :aria-label="$t('identity.files_label')">
          <button
            v-for="name in IDENTITY_FILE_NAMES"
            :key="name"
            type="button"
            role="tab"
            class="flex flex-col gap-px rounded-xl border px-3.5 py-[9px] text-left text-sm transition"
            :class="active === name ? 'border-[rgba(242,163,110,0.55)] bg-[#2f2438]' : 'border-white/10 hover:bg-[#2a2131]'"
            :aria-selected="active === name"
            :data-identity-tab="name"
            @click="active = name"
          >
            <span class="flex items-center gap-[7px] font-semibold">
              {{ $t(TAB_KEYS[name].title) }}
              <span v-if="changed(name)" class="h-[7px] w-[7px] rounded-full bg-primary" role="img" :aria-label="$t('identity.unsaved')" :title="$t('identity.unsaved')" />
            </span>
            <span class="font-mono text-xs text-muted-foreground">{{ name }}</span>
          </button>
        </div>

        <p class="mx-[22px] mb-2 mt-3.5 shrink-0 text-[13.5px] text-[#cfc5d3]">{{ $t(TAB_KEYS[active].hint) }}</p>

        <textarea
          :value="textOf(active)"
          :disabled="loading || busy !== null || (failed?.key === 'identity.load_failed')"
          :aria-label="$t(TAB_KEYS[active].title)"
          class="mx-[22px] min-h-0 flex-1 resize-none rounded-[14px] border border-white/12 bg-[#120d17] px-[18px] py-4 font-mono text-sm leading-[1.7] outline-none focus-visible:border-primary/60 disabled:opacity-60"
          data-identity-text
          @input="onInput"
        />

        <div class="flex shrink-0 flex-wrap items-center gap-2 px-[22px] pb-[18px] pt-3.5">
          <!-- One line says where things stand: what failed, what was saved,
               or how much room is left. -->
          <p v-if="failed" class="m-0 min-w-[200px] flex-1 text-[13px] text-rose-400" role="alert" data-identity-error>
            <!-- Joined here: a leading space inside a template is condensed away. -->
            {{ [$t(failed.key), failed.message].filter(Boolean).join(' ') }}
            <button
              v-if="failed.key === 'identity.changed_elsewhere' || failed.key === 'identity.load_failed'"
              type="button"
              class="ml-1 underline underline-offset-2"
              @click="load"
            >
              {{ $t('identity.reload') }}
            </button>
          </p>
          <p v-else-if="savedKey" class="m-0 min-w-[200px] flex-1 text-[13px] text-emerald-400" role="status" data-identity-saved>
            {{ $t(savedKey) }}
          </p>
          <span v-else-if="loading" class="min-w-[200px] flex-1 text-[13px] text-muted-foreground">{{ $t('identity.loading') }}</span>
          <span
            v-else-if="room !== null"
            class="min-w-[200px] flex-1 text-[13px]"
            :class="room < 0 ? 'text-rose-400' : 'text-muted-foreground'"
            data-identity-room
          >
            {{ room < 0 ? $t('identity.over', { count: format.number(-room) }) : $t('identity.room', { count: format.number(room) }) }}
          </span>
          <span v-else class="flex-1" />
          <button
            type="button"
            class="inline-flex h-[42px] items-center gap-2 rounded-xl bg-[#2a2131] px-4 text-sm font-medium transition hover:bg-[#352a3e] disabled:opacity-50"
            :disabled="busy !== null || dirty.length === 0"
            data-identity-save
            @click="save(false)"
          >
            <Icon v-if="busy === 'save'" name="loader-2" :size="14" class="animate-spin" />
            {{ $t('identity.save') }}
          </button>
          <button
            type="button"
            class="inline-flex h-[42px] items-center gap-2 rounded-xl bg-primary px-4 text-sm font-semibold text-primary-foreground transition hover:bg-[#ffb887] disabled:opacity-50"
            :disabled="busy !== null || dirty.length === 0"
            data-identity-save-restart
            @click="save(true)"
          >
            <Icon v-if="busy === 'restart'" name="loader-2" :size="14" class="animate-spin" />
            {{ $t('identity.save_restart') }}
          </button>
        </div>
      </DialogContent>
    </DialogPortal>
  </DialogRoot>
</template>

<!-- Not scoped: the panel is drawn at the end of <body>. -->
<style>
.identity-panel {
  animation: identity-panel-in 0.32s cubic-bezier(0.22, 0.8, 0.24, 1);
}
@keyframes identity-panel-in {
  from {
    transform: translateX(40px);
    opacity: 0;
  }
}
html[data-motion='off'] .identity-panel {
  animation: none;
}
</style>
