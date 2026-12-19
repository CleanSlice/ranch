<script setup lang="ts">
import { formChanges, formKey, type IFormWrite } from '#setting/utils/formChanges';
import { STORAGE_FIELDS, isBundledStorage } from '#setting/utils/storageFields';
import {
  OWNER_ONLY_STORAGE_TEXT,
  settingLockedFor,
} from '#setting/utils/ownerOnlySettings';

// Step 2 of first-run setup (RANCH-31): where agent files live, here. The
// step used to be a button to Settings › Storage, a form whose grey
// placeholders read as filled-in values and whose Save reported a save that
// sent nothing.
//
// On a local install the storage that came up with Ranch is offered as the
// choice already made: its values are printed, and one button saves them.
// The two keys are never printed: they are write-only settings, here as
// everywhere. "Local" is the API's word (`status.local`), never the
// browser's.
const emit = defineEmits<{ saved: [] }>();

const { t } = useI18n();
const rancherStore = useRancherStore();
const settingStore = useSettingStore();

const local = computed(() => rancherStore.status?.local === true);

// Where agents' files are kept is the Owner's to set (RANCH-79): every
// storage setting is refused to anybody else. So for anybody else the step
// says who finishes it and offers nothing to save.
const authStore = useAuthStore();
const locked = computed(() =>
  STORAGE_FIELDS.some((f) => settingLockedFor(authStore.user?.role, f.group, f.name)),
);

/** The plain values the server holds, by `group.name`. */
const stored = computed(() => {
  const out: Record<string, string | undefined> = {};
  for (const f of STORAGE_FIELDS) {
    const value = settingStore.get(f.group, f.name)?.value;
    out[formKey(f.group, f.name)] = typeof value === 'string' ? value : undefined;
  }
  return out;
});
const anyStored = computed(() =>
  STORAGE_FIELDS.some(
    (f) => !!stored.value[formKey(f.group, f.name)] || settingStore.isSet(f.group, f.name),
  ),
);

type Choice = 'bundled' | 'own';
// Bundled is the choice on a local install, unless something else is stored
// already: then that is what the person is looking at.
const choice = ref<Choice>('own');
const typed = reactive<Record<string, string>>({});
function reset() {
  for (const f of STORAGE_FIELDS) {
    const key = formKey(f.group, f.name);
    typed[key] = f.secret ? '' : (stored.value[key] ?? '');
  }
  choice.value =
    local.value && (!anyStored.value || isBundledStorage(stored.value)) ? 'bundled' : 'own';
}
reset();
// The settings and the status arrive after the step is drawn; until the
// person has touched something, follow them.
const touched = ref(false);
watch([stored, local], () => {
  if (!touched.value) reset();
});

const plainFields = STORAGE_FIELDS.filter((f) => !f.secret);
const ownWrites = computed(() =>
  formChanges(
    STORAGE_FIELDS.map((f) => ({ group: f.group, name: f.name, secret: f.secret })),
    stored.value,
    typed,
  ),
);
const canSave = computed(
  () => !locked.value && (choice.value === 'bundled' || ownWrites.value.length > 0),
);

const saving = ref(false);
const errorMessage = ref<string | null>(null);

async function onSave() {
  if (saving.value || !canSave.value) return;
  saving.value = true;
  errorMessage.value = null;
  // Bundled writes all six: the two keys cannot be compared with what is
  // stored, so they are written, not assumed.
  const writes: IFormWrite[] =
    choice.value === 'bundled'
      ? STORAGE_FIELDS.map((f) => ({ group: f.group, name: f.name, value: f.bundled }))
      : ownWrites.value;
  try {
    const results = await Promise.allSettled(
      writes.map((w) => settingStore.upsert(w.group, w.name, w.value, 'string')),
    );
    const failed = results.flatMap((result, i) =>
      result.status === 'rejected' ? [{ write: writes[i]!, reason: result.reason }] : [],
    );
    if (failed.length) {
      const first = failed[0]!.reason as {
        response?: { data?: { message?: string } };
        message?: string;
      };
      const labels = failed
        .map(({ write }) => STORAGE_FIELDS.find((f) => f.name === write.name)?.label ?? write.name)
        .join(', ');
      errorMessage.value = `Not saved: ${labels}. ${
        first?.response?.data?.message ?? first?.message ?? ''
      }`.trim();
      return;
    }
    // What was typed into a key is stored now and never shown again.
    for (const f of STORAGE_FIELDS) {
      if (f.secret) typed[formKey(f.group, f.name)] = '';
    }
    const status = await rancherStore.fetchStatus();
    if (status?.hasS3) {
      touched.value = false;
      emit('saved');
    } else {
      // Saved, and the install still does not count it as storage.
      errorMessage.value =
        'Saved, but storage is not complete yet: a bucket is needed, and the two access keys go together or not at all.';
    }
  } catch (err: unknown) {
    errorMessage.value = (err as Error)?.message ?? 'Storage was not saved';
  } finally {
    saving.value = false;
  }
}

function pick(next: Choice) {
  if (locked.value) return;
  touched.value = true;
  choice.value = next;
}
</script>

<template>
  <div class="flex flex-col gap-4">
    <div v-if="local" class="grid gap-2 sm:grid-cols-2" role="radiogroup">
      <button
        type="button"
        role="radio"
        :aria-checked="choice === 'bundled'"
        class="rounded-lg border p-3 text-left transition-colors"
        :class="choice === 'bundled' ? 'border-primary bg-primary/5' : 'hover:bg-muted'"
        data-storage-option="bundled"
        :disabled="locked"
        @click="pick('bundled')"
      >
        <span class="block text-sm font-medium">{{ t('rancher.setup.storage.bundled') }}</span>
        <span class="block text-xs text-muted-foreground">{{ t('rancher.setup.storage.bundledText') }}</span>
      </button>
      <button
        type="button"
        role="radio"
        :aria-checked="choice === 'own'"
        class="rounded-lg border p-3 text-left transition-colors"
        :class="choice === 'own' ? 'border-primary bg-primary/5' : 'hover:bg-muted'"
        data-storage-option="own"
        :disabled="locked"
        @click="pick('own')"
      >
        <span class="block text-sm font-medium">{{ t('rancher.setup.storage.own') }}</span>
        <span class="block text-xs text-muted-foreground">{{ t('rancher.setup.storage.ownText') }}</span>
      </button>
    </div>

    <!-- Bundled: the values as values, nothing to type. -->
    <dl
      v-if="choice === 'bundled'"
      class="grid gap-x-4 gap-y-2 rounded-md bg-muted/50 p-3 text-sm sm:grid-cols-[auto_1fr]"
      data-storage-bundled-values
    >
      <template v-for="field in plainFields" :key="field.name">
        <dt class="text-muted-foreground">{{ field.label }}</dt>
        <dd class="font-mono text-xs [overflow-wrap:anywhere] sm:self-center">{{ field.bundled }}</dd>
      </template>
      <dt class="text-muted-foreground">{{ t('rancher.setup.storage.keys') }}</dt>
      <dd class="text-xs sm:self-center">{{ t('rancher.setup.storage.keysBundled') }}</dd>
    </dl>

    <!-- Own: empty fields that look empty. -->
    <div v-else class="grid max-w-xl gap-4" data-storage-own-fields>
      <div v-for="field in STORAGE_FIELDS" :key="field.name" class="grid gap-2">
        <div class="flex items-center justify-between gap-2">
          <Label :for="`setup-${field.name}`">{{ field.label }}</Label>
          <SecretState v-if="field.secret" :set="settingStore.isSet(field.group, field.name)" />
        </div>
        <Input
          :id="`setup-${field.name}`"
          v-model="typed[formKey(field.group, field.name)]"
          :type="field.secret ? 'password' : 'text'"
          :autocomplete="field.secret ? 'new-password' : 'off'"
          :disabled="locked"
          :placeholder="
            field.secret && settingStore.isSet(field.group, field.name)
              ? locked
                ? 'Set'
                : 'Set · replace'
              : 'Not set'
          "
          @input="touched = true"
        />
      </div>
    </div>

    <AccessNote v-if="locked" data-settings-owner-only>
      {{ OWNER_ONLY_STORAGE_TEXT }}
    </AccessNote>

    <p v-if="errorMessage" class="text-sm text-destructive" data-step-error>{{ errorMessage }}</p>

    <div>
      <Button :disabled="saving || !canSave" data-action="save-storage" @click="onSave">
        {{
          saving
            ? t('rancher.setup.storage.saving')
            : choice === 'bundled'
              ? t('rancher.setup.storage.useBundled')
              : t('rancher.setup.storage.save')
        }}
      </Button>
    </div>
  </div>
</template>
