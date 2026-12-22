<script setup lang="ts">
import {
  IconPencil,
  IconPlus,
  IconRefresh,
  IconTrash,
  IconX,
} from '@tabler/icons-vue';
import type { ISecretEntry } from '#agentSecret/stores/agentSecret';
import { formatDateTime } from '#common/utils/format';

const props = defineProps<{ id: string }>();

const store = useAgentSecretStore();

// Lazy so this sub-provider doesn't re-suspend the page once the parent's
// agent data resolves and this component mounts.
useAsyncData(
  `admin-agent-secrets-${props.id}`,
  () => store.fetchForAgent(props.id),
  { lazy: true },
);

// A secret's value is write-only for everybody, the Owner included
// (CLEAN-275): this tab lists names, whether each holds a value and when it
// changed. Adding writes a new one; Replace writes a new value over a stored
// one (the field starts empty, there is nothing to show in it); Delete removes
// it. There is no reveal and no plaintext view: the values never reach here.
const formOpen = ref(false);
// The secret being replaced, or null when adding a new one. The key is locked
// while replacing — changing it would orphan the old key rather than rename it.
const editingName = ref<string | null>(null);
const formKey = ref('');
const formValue = ref('');
const submitting = ref(false);
const saveError = ref<string | null>(null);

function formatDate(iso: string | null): string {
  return formatDateTime(iso) || '—';
}

async function refresh() {
  await store.fetchForAgent(props.id);
}

function openAddForm() {
  editingName.value = null;
  formKey.value = '';
  formValue.value = '';
  saveError.value = null;
  formOpen.value = true;
}

function openReplaceForm(entry: ISecretEntry) {
  editingName.value = entry.name;
  formKey.value = entry.name;
  formValue.value = '';
  saveError.value = null;
  formOpen.value = true;
}

function closeForm() {
  formOpen.value = false;
  editingName.value = null;
  formValue.value = '';
  saveError.value = null;
}

async function onSave() {
  const key = formKey.value.trim();
  const value = formValue.value;
  if (!key) {
    saveError.value = 'Key is required.';
    return;
  }
  if (!value) {
    saveError.value = 'Value is required.';
    return;
  }
  submitting.value = true;
  saveError.value = null;
  try {
    await store.setSecret(props.id, key, value);
    closeForm();
  } catch (err) {
    saveError.value = (err as Error).message || 'Save failed';
  } finally {
    submitting.value = false;
  }
}

async function onDelete(entry: ISecretEntry) {
  if (!window.confirm(`Delete secret "${entry.name}"? This cannot be undone.`)) {
    return;
  }
  submitting.value = true;
  try {
    await store.deleteSecret(props.id, entry.name);
  } catch (err) {
    store.error = (err as Error).message || 'Delete failed';
  } finally {
    submitting.value = false;
  }
}
</script>

<template>
  <div class="flex flex-col gap-3">
    <div class="flex items-center justify-between gap-2">
      <div class="flex items-center gap-2 text-xs text-muted-foreground">
        <span>Provider</span>
        <Badge v-if="store.data" variant="outline" class="font-mono uppercase">
          {{ store.data.provider }}
        </Badge>
        <Badge v-else-if="store.loading" variant="outline">loading…</Badge>
        <Badge v-else variant="outline">—</Badge>
      </div>
      <div class="flex items-center gap-2">
        <Button
          v-if="!formOpen"
          size="sm"
          :disabled="store.loading"
          data-action="add-secret"
          @click="openAddForm"
        >
          <IconPlus class="size-4" />
          Add secret
        </Button>
        <Button
          size="sm"
          variant="outline"
          aria-label="Refresh"
          title="Refresh"
          :disabled="store.loading"
          @click="refresh"
        >
          <IconRefresh
            class="size-4"
            :class="{ 'animate-spin': store.loading }"
          />
        </Button>
      </div>
    </div>

    <p class="text-xs text-muted-foreground">
      Values are write-only: once saved they are never shown again, to anybody.
      Replace one by writing a new value.
    </p>

    <div
      v-if="store.error"
      class="rounded-md border border-destructive/40 bg-destructive/10 p-2 text-xs text-destructive"
    >
      {{ store.error }}
    </div>

    <div v-if="formOpen" class="flex flex-col gap-3 rounded-md border p-3" data-secret-form>
      <div class="flex items-center justify-between">
        <h3 class="text-sm font-semibold">
          {{ editingName !== null ? `Replace ${editingName}` : 'Add secret' }}
        </h3>
        <Button
          variant="ghost"
          size="sm"
          class="h-7 px-2"
          aria-label="Close"
          title="Close"
          :disabled="submitting"
          @click="closeForm"
        >
          <IconX class="size-3.5" />
        </Button>
      </div>

      <div class="flex flex-col gap-1.5">
        <Label for="secret-key" class="text-xs">
          Key
          <span class="text-muted-foreground">(e.g. instagram:password)</span>
        </Label>
        <Input
          id="secret-key"
          v-model="formKey"
          placeholder="service:field"
          :disabled="submitting || editingName !== null"
          class="font-mono text-xs"
        />
      </div>

      <div class="flex flex-col gap-1.5">
        <Label for="secret-value" class="text-xs">
          {{ editingName !== null ? 'New value' : 'Value' }}
        </Label>
        <Input
          id="secret-value"
          v-model="formValue"
          type="password"
          autocomplete="new-password"
          data-secret-field="value"
          :placeholder="editingName !== null ? 'Set · replace' : 'secret value'"
          :disabled="submitting"
          class="font-mono text-xs"
        />
      </div>

      <p v-if="saveError" class="text-xs text-destructive">{{ saveError }}</p>

      <div class="flex justify-end gap-2">
        <Button variant="outline" :disabled="submitting" @click="closeForm">
          Cancel
        </Button>
        <Button :disabled="submitting" data-action="save-secret" @click="onSave">
          {{ submitting ? 'Saving…' : editingName !== null ? 'Replace' : 'Add' }}
        </Button>
      </div>
    </div>

    <div
      v-if="!store.loading && store.data && store.data.secrets.length === 0"
      class="rounded-md border border-dashed p-4 text-center text-xs text-muted-foreground"
    >
      No secrets stored for this agent.
    </div>

    <dl
      v-else-if="store.data && store.data.secrets.length > 0"
      class="grid grid-cols-1 gap-x-6 gap-y-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto]"
    >
      <template v-for="entry in store.data.secrets" :key="entry.name">
        <dt
          class="font-mono text-xs text-muted-foreground"
          :title="entry.name"
          :data-secret-name="entry.name"
        >
          <div class="truncate">{{ entry.name }}</div>
          <div
            v-if="entry.updatedAt"
            class="text-[10px] text-muted-foreground/70"
          >
            {{ formatDate(entry.updatedAt) }}
          </div>
        </dt>
        <dd class="min-w-0">
          <SecretState :set="entry.set" />
        </dd>
        <dd class="flex items-center justify-end gap-1">
          <button
            type="button"
            class="text-muted-foreground hover:text-foreground disabled:opacity-50"
            title="Replace"
            data-action="replace-secret"
            :disabled="formOpen || submitting"
            @click="openReplaceForm(entry)"
          >
            <IconPencil class="size-4" />
          </button>
          <button
            type="button"
            class="text-muted-foreground hover:text-destructive disabled:opacity-50"
            title="Delete"
            data-action="delete-secret"
            :disabled="formOpen || submitting"
            @click="onDelete(entry)"
          >
            <IconTrash class="size-4" />
          </button>
        </dd>
      </template>
    </dl>
  </div>
</template>
