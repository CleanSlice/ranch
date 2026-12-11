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
const props = defineProps<{ agent: IAgentData | null }>();
const emit = defineEmits<{ close: [] }>();

const agentStore = useAgentStore();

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
    active.value = 'SOUL.md';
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
      <DialogOverlay class="fixed inset-0 z-50 bg-black/60" />
      <DialogContent
        class="fixed left-1/2 top-1/2 z-50 flex max-h-[calc(100dvh-32px)] w-[calc(100%-32px)] max-w-2xl -translate-x-1/2 -translate-y-1/2 flex-col gap-4 overflow-hidden rounded-2xl border bg-card p-5 text-card-foreground shadow-xl"
        data-identity-editor
      >
        <div class="flex items-start justify-between gap-3">
          <div class="min-w-0">
            <DialogTitle class="text-base font-semibold">
              {{ $t('identity.title', { name: agent?.name ?? '' }) }}
            </DialogTitle>
            <DialogDescription class="mt-1 text-sm text-muted-foreground">
              {{ $t('identity.description') }}
            </DialogDescription>
          </div>
          <DialogClose
            class="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-muted-foreground transition hover:bg-muted hover:text-foreground"
            :aria-label="$t('identity.close')"
          >
            <Icon name="x" :size="16" />
          </DialogClose>
        </div>

        <div role="tablist" class="flex flex-wrap gap-1.5" :aria-label="$t('identity.files_label')">
          <button
            v-for="name in IDENTITY_FILE_NAMES"
            :key="name"
            type="button"
            role="tab"
            class="inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-sm transition"
            :class="active === name ? 'border-primary bg-primary/10 text-foreground' : 'text-muted-foreground hover:text-foreground'"
            :aria-selected="active === name"
            :data-identity-tab="name"
            @click="active = name"
          >
            {{ $t(TAB_KEYS[name].title) }}
            <span class="font-mono text-[10.5px] text-muted-foreground">{{ name }}</span>
            <span v-if="changed(name)" class="h-1.5 w-1.5 rounded-full bg-primary" :title="$t('identity.unsaved')" />
          </button>
        </div>

        <p class="text-xs text-muted-foreground">{{ $t(TAB_KEYS[active].hint) }}</p>

        <textarea
          :value="textOf(active)"
          :disabled="loading || busy !== null || (failed?.key === 'identity.load_failed')"
          :aria-label="$t(TAB_KEYS[active].title)"
          class="min-h-[240px] w-full flex-1 resize-y rounded-xl border bg-background p-3 font-mono text-[13px] leading-relaxed outline-none focus-visible:ring-2 focus-visible:ring-primary/50"
          data-identity-text
          @input="onInput"
        />

        <div class="flex flex-wrap items-center justify-between gap-2 text-xs">
          <span v-if="loading" class="text-muted-foreground">{{ $t('identity.loading') }}</span>
          <span
            v-else-if="room !== null"
            :class="room < 0 ? 'text-rose-600 dark:text-rose-400' : 'text-muted-foreground'"
            data-identity-room
          >
            {{ room < 0 ? $t('identity.over', { count: -room }) : $t('identity.room', { count: room }) }}
          </span>
          <span v-else />
          <span class="text-muted-foreground">{{ $t('identity.applies_on_start') }}</span>
        </div>

        <p v-if="failed" class="text-sm text-rose-600 dark:text-rose-400" role="alert" data-identity-error>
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
        <p v-else-if="savedKey" class="text-sm text-emerald-600 dark:text-emerald-400" role="status" data-identity-saved>
          {{ $t(savedKey) }}
        </p>

        <div class="flex flex-wrap justify-end gap-2">
          <button
            type="button"
            class="inline-flex items-center gap-1.5 rounded-full border bg-background px-4 py-2 text-sm font-medium transition hover:bg-muted disabled:opacity-50"
            :disabled="busy !== null || dirty.length === 0"
            data-identity-save
            @click="save(false)"
          >
            <Icon :name="busy === 'save' ? 'loader-2' : 'check'" :size="14" :class="busy === 'save' ? 'animate-spin' : undefined" />
            {{ $t('identity.save') }}
          </button>
          <button
            type="button"
            class="inline-flex items-center gap-1.5 rounded-full bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground transition hover:opacity-95 disabled:opacity-50"
            :disabled="busy !== null || dirty.length === 0"
            data-identity-save-restart
            @click="save(true)"
          >
            <Icon :name="busy === 'restart' ? 'loader-2' : 'rotate-cw'" :size="14" :class="busy === 'restart' ? 'animate-spin' : undefined" />
            {{ $t('identity.save_restart') }}
          </button>
        </div>
      </DialogContent>
    </DialogPortal>
  </DialogRoot>
</template>
