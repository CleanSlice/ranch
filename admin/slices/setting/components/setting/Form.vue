<script setup lang="ts">
import { formatClockSeconds } from '#common/utils/format';
import type { SetupStepId } from '#rancher/utils/setupSteps';
import { formChanges, formKey } from '#setting/utils/formChanges';
import { createFormSeed, seedValues } from '#common/utils/formSeed';
import {
  APPROVED_SETTINGS_TEXT,
  keptFromAssistant,
} from '#agent/utils/agentAccess';
import {
  OWNER_ONLY_MARK,
  OWNER_ONLY_SETTINGS_TEXT,
  settingLockedFor,
} from '#setting/utils/ownerOnlySettings';

interface IFieldDef {
  group: string;
  name: string;
  label: string;
  description?: string;
  // `toggle` stores the strings 'true' / 'false' — settings are text either
  // way, and a switch nobody can find is not a switch (CLEAN-105).
  type?: 'text' | 'password' | 'toggle';
  placeholder?: string;
  // Localhost / dev default. Pre-filled when no value is saved, and used
  // as the target for the "Reset to localhost values" button.
  default?: string;
}

interface IProps {
  title: string;
  description?: string;
  resetLabel?: string;
  fields: IFieldDef[];
  /**
   * The step of first-run setup these settings complete (RANCH-31). While
   * that step is open the form says so and offers to save and go back.
   */
  setupStep?: SetupStepId;
}

const props = defineProps<IProps>();

const settingStore = useSettingStore();
const authStore = useAuthStore();
const rancherStore = useRancherStore();
// Some settings are the Owner's to write (RANCH-79): where stored secrets and
// files are sent. For anybody else such a field is shown with its value and
// cannot be changed; the API refuses the write either way.
function locked(f: IFieldDef): boolean {
  return settingLockedFor(authStore.user?.role, f.group, f.name);
}
const anyLocked = computed(() => props.fields.some(locked));
// An Admin's change to one of these settings reaches every agent but the
// Ranch assistant, which keeps the value the Owner approved (CLEAN-271).
// Said only where there is something left to change.
const keptBack = computed(() =>
  keptFromAssistant(
    authStore.user?.role,
    props.fields.filter((field) => !locked(field)).map((field) => field.group),
  ),
);
// Keyed by the fields it shows, not by a constant: a page may now carry more
// than one of these forms, and two useAsyncData calls sharing a key with
// different handlers is undefined behaviour. The values themselves live in the
// store — this only tracks the load (docs/state.md).
const loadKey = `admin-settings-${props.fields
  .map((f) => `${f.group}.${f.name}`)
  .join(',')}`;
// Not waited for (RANCH-40): the form is on screen at once. The fields take
// the saved values when the answer arrives, see below.
const { status, refresh: reload } = useAsyncData(loadKey, () => settingStore.fetchAll(), {
  lazy: true,
});
// The saved values are known once the request has answered, or when the store
// already holds settings from another page of this session.
const loaded = computed(
  () => status.value === 'success' || settingStore.settings.length > 0,
);

const keyOf = formKey;

// A secret is write-only for everybody, the Owner included (CLEAN-275): the
// API answers `secret: true` with no value. Its field starts empty, says
// whether something is stored, keeps it when saved empty, and replaces it
// with what is typed. A field declared `password` is treated as one before
// its row exists.
function isSecret(f: IFieldDef): boolean {
  return f.type === 'password' || settingStore.get(f.group, f.name)?.secret === true;
}

/** What the fields show for what is stored now, and whether anything is. */
function readStored(): { values: Record<string, string>; anyStored: boolean } {
  const read: Record<string, string> = {};
  let any = false;
  for (const f of props.fields) {
    const existing = settingStore.get(f.group, f.name);
    if (isSecret(f)) {
      read[keyOf(f.group, f.name)] = '';
      if (existing?.set) any = true;
      continue;
    }
    const stored = typeof existing?.value === 'string' ? existing.value : '';
    read[keyOf(f.group, f.name)] = stored;
    if (stored) any = true;
  }
  return { values: read, anyStored: any };
}

// The fields are drawn from what the store holds now, which may be nothing
// yet. When the answer arrives each field still as it was drawn takes the
// saved value, and a field the operator has already changed is left alone
// (`seedValues`). Once per form: a later refresh does not touch the fields.
const first = readStored();
let drawn = first.values;
const values = reactive<Record<string, string>>({ ...first.values });
const anyStored = ref(first.anyStored);
const seed = createFormSeed<string>();
watch(
  status,
  (now) => {
    if (now !== 'success' || !seed.shouldSeed(loadKey)) return;
    const fresh = readStored();
    Object.assign(values, seedValues(values, drawn, fresh.values));
    drawn = fresh.values;
    anyStored.value = fresh.anyStored;
    seed.markSeeded(loadKey);
  },
  { immediate: true },
);

// Show the "Use localhost values" banner only on a fresh install — if any
// field already has a saved value we assume the operator knows what they're
// doing (likely AWS or a custom MinIO) and the banner becomes noise. Not
// before the saved values are known: until then nothing is "fresh".
const showLocalHint = computed(
  () =>
    loaded.value &&
    !anyStored.value &&
    props.fields.some((f) => f.default !== undefined && !locked(f)),
);

function resetToDefaults() {
  for (const f of props.fields) {
    if (f.default !== undefined && !locked(f)) {
      values[keyOf(f.group, f.name)] = f.default;
    }
  }
}

const saving = ref(false);
const savedAt = ref<string | null>(null);
const errorMessage = ref<string | null>(null);
const removing = ref<string | null>(null);

/** Clears a stored secret: DELETE /settings/:group/:name, the only way to empty one. */
async function onRemoveSecret(f: IFieldDef) {
  const k = keyOf(f.group, f.name);
  removing.value = k;
  errorMessage.value = null;
  try {
    await settingStore.remove(f.group, f.name);
    values[k] = '';
  } catch (err: unknown) {
    const e = err as { response?: { data?: { message?: string } }; message?: string };
    errorMessage.value = e?.response?.data?.message ?? e?.message ?? 'Remove failed';
  } finally {
    removing.value = null;
  }
}

// What a save would send, asked before anything is sent (RANCH-31). The form
// used to await an empty list and then print "Saved at …": Save on an
// untouched form claimed a save that never left the browser. An empty secret
// keeps the stored one; a typed one replaces it.
const changes = computed(() => {
  const stored: Record<string, string | undefined> = {};
  for (const f of props.fields) {
    const current = settingStore.get(f.group, f.name)?.value;
    stored[keyOf(f.group, f.name)] = typeof current === 'string' ? current : undefined;
  }
  // A locked field is never sent: its save would be refused.
  return formChanges(
    props.fields
      .filter((f) => !locked(f))
      .map((f) => ({ group: f.group, name: f.name, secret: isSecret(f) })),
    stored,
    values,
  );
});
const dirty = computed(() => changes.value.length > 0);

// "Saved at" is about what the fields show. Once they differ from what is
// stored again, it is no longer true of them.
watch(dirty, (isDirty) => {
  if (isDirty) savedAt.value = null;
});

// The setting keys are for someone looking a value up in the database or in
// the API, not for someone filling the form in: one switch shows them all.
const showKeys = ref(false);

// First-run setup (RANCH-31): these settings are one of its steps. While the
// step is open the form says so and offers the way back; once it is done, or
// when the status is not known, the form is the ordinary settings form.
const setupOpen = computed(() => {
  if (!props.setupStep) return false;
  const step = rancherStore.steps.find((s) => s.id === props.setupStep);
  return !!step && step.state !== 'done';
});
const setupStepNumber = computed(
  () => rancherStore.steps.find((s) => s.id === props.setupStep)?.number ?? null,
);
if (import.meta.client && props.setupStep) {
  onMounted(() => void rancherStore.ensureStatus().catch(() => undefined));
}

/** Returns whether everything that had to be sent was accepted. */
async function onSave(): Promise<boolean> {
  const writes = changes.value;
  if (writes.length === 0) return true;
  saving.value = true;
  errorMessage.value = null;
  try {
    await Promise.all(
      writes.map((w) => settingStore.upsert(w.group, w.name, w.value, 'string')),
    );
    // What was typed into a secret is now stored and never shown again.
    for (const f of props.fields) {
      if (isSecret(f)) values[keyOf(f.group, f.name)] = '';
    }
    savedAt.value = formatClockSeconds(new Date());
    // The setup count follows what was just saved, here and in the menu.
    if (props.setupStep) void rancherStore.fetchStatus().catch(() => undefined);
    return true;
  } catch (err: unknown) {
    const e = err as { response?: { data?: { message?: string } }; message?: string };
    errorMessage.value = e?.response?.data?.message ?? e?.message ?? 'Save failed';
    return false;
  } finally {
    saving.value = false;
  }
}

async function onSaveAndContinue() {
  if (!(await onSave())) return;
  await rancherStore.fetchStatus().catch(() => undefined);
  await navigateTo('/rancher');
}
</script>

<template>
  <div class="flex flex-col gap-6" :data-load-state="loaded ? 'shown' : 'loading'">
    <div
      v-if="setupOpen"
      class="flex flex-wrap items-center justify-between gap-3 rounded-md border border-primary/40 bg-primary/5 px-4 py-3 text-sm"
      data-setup-banner
    >
      <span>
        <span class="font-medium">Step {{ setupStepNumber }} of setup.</span>
        Agents keep their files here between restarts.
      </span>
      <NuxtLink to="/rancher" class="text-xs underline underline-offset-2">
        Back to setup
      </NuxtLink>
    </div>
    <Card>
      <CardHeader>
        <div class="flex items-start justify-between gap-4">
          <div class="flex flex-col gap-1.5">
            <CardTitle>{{ title }}</CardTitle>
            <CardDescription v-if="description">{{ description }}</CardDescription>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            class="shrink-0 text-xs text-muted-foreground"
            data-action="toggle-setting-keys"
            :aria-pressed="showKeys"
            @click="showKeys = !showKeys"
          >
            {{ showKeys ? 'Hide setting keys' : 'Show setting keys' }}
          </Button>
        </div>
      </CardHeader>
      <div
        v-if="showLocalHint"
        class="mx-6 mb-4 flex flex-col items-start gap-3 rounded-md border border-dashed bg-muted/40 px-4 py-3 text-sm sm:flex-row sm:items-center sm:justify-between sm:gap-4"
      >
        <span class="text-muted-foreground">
          Local install? Pre-fill all fields with bundled defaults (MinIO,
          localhost) — useful for first-time <code>make dev</code> setup.
        </span>
        <Button
          type="button"
          size="sm"
          variant="outline"
          @click="resetToDefaults"
        >
          {{ resetLabel ?? 'Use localhost values' }}
        </Button>
      </div>
      <CardContent class="grid max-w-xl gap-4">
        <div
          v-for="field in fields"
          :key="keyOf(field.group, field.name)"
          class="grid gap-2"
        >
          <!-- A toggle reads as "on unless it was turned off": an unsaved
               setting is the default, and the default is on. -->
          <div
            v-if="field.type === 'toggle'"
            class="flex items-center gap-2.5"
          >
            <Checkbox
              :id="keyOf(field.group, field.name)"
              :model-value="values[keyOf(field.group, field.name)] !== 'false'"
              :disabled="locked(field)"
              @update:model-value="
                (v: boolean | 'indeterminate') =>
                  (values[keyOf(field.group, field.name)] =
                    v === true ? 'true' : 'false')
              "
            />
            <Label :for="keyOf(field.group, field.name)">
              {{ field.label }}
            </Label>
            <span v-if="locked(field)" class="shrink-0 whitespace-nowrap text-xs text-muted-foreground" data-owner-only>
              {{ OWNER_ONLY_MARK }}
            </span>
          </div>
          <template v-else-if="isSecret(field)">
            <div class="flex items-center justify-between gap-2">
              <Label :for="keyOf(field.group, field.name)">
                {{ field.label }}
              </Label>
              <span class="flex items-center gap-2">
                <span v-if="locked(field)" class="shrink-0 whitespace-nowrap text-xs text-muted-foreground" data-owner-only>
                  {{ OWNER_ONLY_MARK }}
                </span>
                <SecretState :set="settingStore.isSet(field.group, field.name)" />
              </span>
            </div>
            <div class="flex items-center gap-2">
              <Input
                :id="keyOf(field.group, field.name)"
                v-model="values[keyOf(field.group, field.name)]"
                type="password"
                autocomplete="new-password"
                :disabled="locked(field)"
                :data-secret-field="`${field.group}.${field.name}`"
                :placeholder="
                  settingStore.isSet(field.group, field.name)
                    ? locked(field)
                      ? 'Set'
                      : 'Set · replace'
                    : field.default !== undefined
                      ? 'Not set'
                      : (field.placeholder ?? 'Not set')
                "
              />
              <Button
                v-if="settingStore.isSet(field.group, field.name) && !locked(field)"
                type="button"
                variant="outline"
                size="sm"
                data-action="remove-secret"
                :disabled="removing === keyOf(field.group, field.name)"
                @click="onRemoveSecret(field)"
              >
                {{ removing === keyOf(field.group, field.name) ? 'Removing…' : 'Remove' }}
              </Button>
            </div>
          </template>
          <template v-else>
            <div class="flex items-center justify-between gap-2">
              <Label :for="keyOf(field.group, field.name)">
                {{ field.label }}
              </Label>
              <span v-if="locked(field)" class="shrink-0 whitespace-nowrap text-xs text-muted-foreground" data-owner-only>
                {{ OWNER_ONLY_MARK }}
              </span>
            </div>
            <Input
              :id="keyOf(field.group, field.name)"
              v-model="values[keyOf(field.group, field.name)]"
              :disabled="locked(field)"
              :type="field.type ?? 'text'"
              :placeholder="field.default !== undefined ? 'Not set' : field.placeholder"
              :autocomplete="field.type === 'password' ? 'off' : undefined"
            />
          </template>
          <p v-if="field.description" class="text-xs text-muted-foreground">
            {{ field.description }}
          </p>
          <p v-if="showKeys" class="text-xs text-muted-foreground/70" data-setting-key>
            {{ field.group }}/{{ field.name }}
          </p>
        </div>
      </CardContent>
    </Card>

    <AccessNote v-if="anyLocked" data-settings-owner-only>
      {{ OWNER_ONLY_SETTINGS_TEXT }}
    </AccessNote>
    <AccessNote v-if="keptBack" data-settings-kept-back>
      {{ APPROVED_SETTINGS_TEXT }}
    </AccessNote>

    <div class="flex flex-wrap items-center gap-3">
      <!-- No save before the saved values are known (RANCH-40): what would be
           sent is worked out against them. -->
      <Button
        v-if="setupOpen"
        :disabled="saving || !dirty || !loaded"
        data-action="save-and-continue"
        @click="onSaveAndContinue"
      >
        {{ saving ? 'Saving…' : 'Save and continue setup' }}
      </Button>
      <Button
        :variant="setupOpen ? 'outline' : 'default'"
        :disabled="saving || !dirty || !loaded"
        data-action="save-settings"
        @click="onSave"
      >
        {{ saving ? 'Saving…' : 'Save changes' }}
      </Button>
      <!-- The saved values did not arrive: said, with a way to ask again.
           Save stays off, because what it sends is worked out against them. -->
      <span
        v-if="!loaded && status === 'error'"
        role="alert"
        class="flex items-center gap-2 text-xs text-destructive"
        data-load-state="failed"
      >
        The saved values could not be loaded.
        <button type="button" class="font-medium underline underline-offset-2" @click="reload()">
          Try again
        </button>
      </span>
      <span v-else-if="!loaded" class="text-xs text-muted-foreground" data-settings-loading>
        Loading saved values…
      </span>
      <span v-else-if="savedAt" class="text-xs text-muted-foreground" data-saved-at>
        Saved at {{ savedAt }}
      </span>
      <span v-else-if="!dirty && !errorMessage" class="text-xs text-muted-foreground">
        Nothing to save
      </span>
      <span v-if="errorMessage" class="text-xs text-destructive" data-save-error>
        {{ errorMessage }}
      </span>
    </div>
  </div>
</template>
