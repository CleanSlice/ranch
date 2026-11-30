<script setup lang="ts">
import { formatClockSeconds } from '#common/utils/format';
import {
  APPROVED_SETTINGS_TEXT,
  keptFromAssistant,
} from '#agent/utils/agentAccess';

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
}

const props = defineProps<IProps>();

const settingStore = useSettingStore();
const authStore = useAuthStore();
// An Admin's change to one of these settings reaches every agent but the
// Ranch assistant, which keeps the value the Owner approved (CLEAN-271).
const keptBack = computed(() =>
  keptFromAssistant(
    authStore.user?.role,
    props.fields.map((field) => field.group),
  ),
);
// Keyed by the fields it shows, not by a constant: a page may now carry more
// than one of these forms, and two useAsyncData calls sharing a key with
// different handlers is undefined behaviour. The values themselves live in the
// store — this only tracks the load (docs/state.md).
const loadKey = `admin-settings-${props.fields
  .map((f) => `${f.group}.${f.name}`)
  .join(',')}`;
await useAsyncData(loadKey, () => settingStore.fetchAll());

const keyOf = (g: string, n: string) => `${g}.${n}`;

// A secret is write-only for everybody, the Owner included (CLEAN-275): the
// API answers `secret: true` with no value. Its field starts empty, says
// whether something is stored, keeps it when saved empty, and replaces it
// with what is typed. A field declared `password` is treated as one before
// its row exists.
function isSecret(f: IFieldDef): boolean {
  return f.type === 'password' || settingStore.get(f.group, f.name)?.secret === true;
}

const values = reactive<Record<string, string>>({});
let anyStored = false;
for (const f of props.fields) {
  const existing = settingStore.get(f.group, f.name);
  if (isSecret(f)) {
    values[keyOf(f.group, f.name)] = '';
    if (existing?.set) anyStored = true;
    continue;
  }
  const stored = typeof existing?.value === 'string' ? existing.value : '';
  values[keyOf(f.group, f.name)] = stored;
  if (stored) anyStored = true;
}

// Show the "Use localhost values" banner only on a fresh install — if any
// field already has a saved value we assume the operator knows what they're
// doing (likely AWS or a custom MinIO) and the banner becomes noise.
const showLocalHint = computed(
  () => !anyStored && props.fields.some((f) => f.default !== undefined),
);

function resetToDefaults() {
  for (const f of props.fields) {
    if (f.default !== undefined) {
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

async function onSave() {
  saving.value = true;
  errorMessage.value = null;
  try {
    const tasks: Promise<unknown>[] = [];
    for (const f of props.fields) {
      const k = keyOf(f.group, f.name);
      const next = values[k] ?? '';
      if (isSecret(f)) {
        // Empty keeps the stored secret; typed replaces it.
        if (next.trim()) tasks.push(settingStore.upsert(f.group, f.name, next, 'string'));
        continue;
      }
      const current = settingStore.get(f.group, f.name)?.value;
      if (next !== (typeof current === 'string' ? current : '')) {
        tasks.push(settingStore.upsert(f.group, f.name, next, 'string'));
      }
    }
    await Promise.all(tasks);
    // What was typed into a secret is now stored and never shown again.
    for (const f of props.fields) {
      if (isSecret(f)) values[keyOf(f.group, f.name)] = '';
    }
    savedAt.value = formatClockSeconds(new Date());
  } catch (err: unknown) {
    const e = err as { response?: { data?: { message?: string } }; message?: string };
    errorMessage.value = e?.response?.data?.message ?? e?.message ?? 'Save failed';
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <div class="flex flex-col gap-6">
    <Card>
      <CardHeader>
        <CardTitle>{{ title }}</CardTitle>
        <CardDescription v-if="description">{{ description }}</CardDescription>
      </CardHeader>
      <div
        v-if="showLocalHint"
        class="mx-6 mb-4 flex items-center justify-between gap-4 rounded-md border border-dashed bg-muted/40 px-4 py-3 text-sm"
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
              @update:model-value="
                (v: boolean | 'indeterminate') =>
                  (values[keyOf(field.group, field.name)] =
                    v === true ? 'true' : 'false')
              "
            />
            <Label :for="keyOf(field.group, field.name)">
              {{ field.label }}
            </Label>
          </div>
          <template v-else-if="isSecret(field)">
            <div class="flex items-center justify-between gap-2">
              <Label :for="keyOf(field.group, field.name)">
                {{ field.label }}
              </Label>
              <SecretState :set="settingStore.isSet(field.group, field.name)" />
            </div>
            <div class="flex items-center gap-2">
              <Input
                :id="keyOf(field.group, field.name)"
                v-model="values[keyOf(field.group, field.name)]"
                type="password"
                autocomplete="new-password"
                :data-secret-field="`${field.group}.${field.name}`"
                :placeholder="
                  settingStore.isSet(field.group, field.name)
                    ? 'Set · replace'
                    : (field.placeholder ?? 'Not set')
                "
              />
              <Button
                v-if="settingStore.isSet(field.group, field.name)"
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
            <Label :for="keyOf(field.group, field.name)">
              {{ field.label }}
            </Label>
            <Input
              :id="keyOf(field.group, field.name)"
              v-model="values[keyOf(field.group, field.name)]"
              :type="field.type ?? 'text'"
              :placeholder="field.placeholder"
              :autocomplete="field.type === 'password' ? 'off' : undefined"
            />
          </template>
          <p v-if="field.description" class="text-xs text-muted-foreground">
            {{ field.description }}
          </p>
          <p class="text-xs text-muted-foreground/70">
            {{ field.group }}/{{ field.name }}
          </p>
        </div>
      </CardContent>
    </Card>

    <AccessNote v-if="keptBack" data-settings-kept-back>
      {{ APPROVED_SETTINGS_TEXT }}
    </AccessNote>

    <div class="flex items-center gap-3">
      <Button :disabled="saving" @click="onSave">
        {{ saving ? 'Saving…' : 'Save changes' }}
      </Button>
      <span v-if="savedAt" class="text-xs text-muted-foreground">
        Saved at {{ savedAt }}
      </span>
      <span v-if="errorMessage" class="text-xs text-destructive">
        {{ errorMessage }}
      </span>
    </div>
  </div>
</template>
