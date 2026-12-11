<script setup lang="ts">
import { Gauge } from 'lucide-vue-next';
import { Button } from '#theme/components/ui/button';
import { Input } from '#theme/components/ui/input';
import { Label } from '#theme/components/ui/label';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '#theme/components/ui/sheet';
import { formatNumber } from '#common/utils/format';
import { AGENT_QUOTA_MAX, AGENT_QUOTA_MIN } from '#agentQuota/domain';
import { agentQuotaOverLine, parseAgentQuota } from '#agentQuota/utils/agentQuota';

/**
 * The Agents card of a User's Access section (RANCH-62, specs/048 Story 3,
 * contracts/ui.md "Agents"): how many agents the account owns of how many it
 * may, and where that number comes from. Opening it shows the number field
 * in a side sheet. The face is the profile's shared access card (RANCH-65).
 */
const props = defineProps<{ userId: string; firstName: string }>();

const store = useAgentQuotaStore();
const quota = computed(() => store.byId(props.userId));

// Loading state from the request, content from the store (docs/state.md).
const loadError = ref<string | null>(null);
const { pending: loading } = useAsyncData(
  `admin-user-agent-quota-${props.userId}`,
  async () => {
    loadError.value = null;
    try {
      await store.fetchById(props.userId);
    } catch (err) {
      loadError.value = err instanceof Error && err.message ? err.message : 'The agent quota could not be read.';
    }
    return true;
  },
);

const open = ref(false);
// A number input's v-model may hand back a number or, when empty, a string.
const value = ref<string | number>('');
const saving = ref(false);
const saveError = ref<string | null>(null);

// The field starts at the number in force, each time the sheet opens.
watch(open, (isOpen) => {
  if (isOpen && quota.value) value.value = String(quota.value.quota);
  saveError.value = null;
});

const parsed = computed(() => parseAgentQuota(value.value));
const invalid = computed(() => String(value.value).trim() !== '' && parsed.value === null);
const changed = computed(
  () => parsed.value !== null && (parsed.value !== quota.value?.quota || quota.value?.source === 'role'),
);

const overLine = computed(() =>
  quota.value && quota.value.over > 0
    ? agentQuotaOverLine(props.firstName, quota.value.over, formatNumber(quota.value.over))
    : null,
);

const rows = computed(() => {
  if (!quota.value) {
    const value = loading.value ? 'Loading…' : (loadError.value ?? 'The agent quota could not be read.');
    return [{ label: 'Quota', value, key: 'count' }];
  }
  return [
    {
      label: 'Quota',
      value: `${formatNumber(quota.value.owned)} of ${formatNumber(quota.value.quota)}`,
      key: 'count',
      tone: quota.value.over > 0 ? ('warning' as const) : undefined,
    },
    {
      label: 'Set by',
      value: quota.value.source === 'user' ? 'This account' : 'The User role',
      key: 'source',
    },
  ];
});

const messageOf = (err: unknown, fallback: string) =>
  err instanceof Error && err.message ? err.message : fallback;

async function save() {
  if (parsed.value === null || saving.value) return;
  saving.value = true;
  saveError.value = null;
  try {
    const saved = await store.save(props.userId, parsed.value);
    if (saved) value.value = String(saved.quota);
  } catch (err) {
    saveError.value = messageOf(err, 'The quota could not be saved.');
    void store.fetchById(props.userId).catch(() => undefined);
  } finally {
    saving.value = false;
  }
}

async function useRole() {
  if (saving.value) return;
  saving.value = true;
  saveError.value = null;
  try {
    const saved = await store.reset(props.userId);
    if (saved) value.value = String(saved.quota);
  } catch (err) {
    saveError.value = messageOf(err, 'The quota could not be reset.');
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <UserItemAccessCard
    title="Agents"
    :description="`How many agents ${firstName} may create.`"
    open-label="Open agent quota"
    tone="sky"
    :rows="rows"
    data-agent-quota-card
    @open="open = true"
  >
    <template #icon><Gauge /></template>
  </UserItemAccessCard>

  <Sheet v-model:open="open">
    <SheetContent side="right" class="w-full gap-0 overflow-y-auto sm:max-w-md" data-agent-quota-sheet>
      <SheetHeader>
        <SheetTitle>Agents for {{ firstName }}</SheetTitle>
        <SheetDescription>
          How many agents {{ firstName }} may create. Agents over the number
          keep running; only new ones are refused.
        </SheetDescription>
      </SheetHeader>
      <form v-if="quota" class="flex flex-col gap-4 px-4 pb-6" @submit.prevent="save">
        <p class="text-sm tabular-nums">
          {{ firstName }} has {{ formatNumber(quota.owned) }}
          {{ quota.owned === 1 ? 'agent' : 'agents' }}. The User role's number is
          {{ formatNumber(quota.roleQuota) }}.
        </p>
        <div class="grid gap-2">
          <Label for="agent-quota-value">Agents {{ firstName }} may create</Label>
          <Input
            id="agent-quota-value"
            v-model="value"
            type="number"
            inputmode="numeric"
            :min="AGENT_QUOTA_MIN"
            :max="AGENT_QUOTA_MAX"
            step="1"
            class="w-32"
            :aria-invalid="invalid || undefined"
            aria-describedby="agent-quota-hint"
            data-agent-quota-input
          />
          <p id="agent-quota-hint" class="text-xs" :class="invalid ? 'text-destructive' : 'text-muted-foreground'">
            A whole number from {{ AGENT_QUOTA_MIN }} to {{ formatNumber(AGENT_QUOTA_MAX) }}.
          </p>
        </div>
        <div class="flex flex-wrap items-center gap-2">
          <Button type="submit" :disabled="!changed || saving" data-agent-quota-save>
            {{ saving ? 'Saving…' : 'Save' }}
          </Button>
          <Button
            v-if="quota.source === 'user'"
            type="button"
            variant="ghost"
            :disabled="saving"
            data-agent-quota-reset
            @click="useRole"
          >
            Use the role's number
          </Button>
        </div>
        <p v-if="overLine" class="text-sm text-amber-700 dark:text-amber-300" role="status">
          {{ overLine }}
        </p>
        <p v-if="saveError" class="text-sm text-destructive" role="alert">{{ saveError }}</p>
      </form>
    </SheetContent>
  </Sheet>
</template>
