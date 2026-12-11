<script setup lang="ts">
import { toast } from 'vue-sonner';
import { Button } from '#theme/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '#theme/components/ui/card';
import { Input } from '#theme/components/ui/input';
import { Label } from '#theme/components/ui/label';
import { formatNumber } from '#common/utils/format';
import { AGENT_QUOTA_MAX, AGENT_QUOTA_MIN } from '#agentQuota/domain';
import { parseAgentQuota, roleOfferDiffs } from '#agentQuota/utils/agentQuota';

/**
 * What Users get (RANCH-62, specs/048 Story 3, contracts/ui.md "Settings →
 * Agents"): the number of agents each User may create, how many templates
 * have the Users audience, and everybody who differs from the role. The
 * Owner's card; the API refuses it to anybody else.
 */
const store = useAgentQuotaStore();

const loadError = ref<string | null>(null);
const messageOf = (err: unknown, fallback: string) =>
  err instanceof Error && err.message ? err.message : fallback;

// A number input's v-model may hand back a number or, when empty, a string.
const value = ref<string | number>('');
const offer = computed(() => store.roleOffer);

onMounted(async () => {
  try {
    const loaded = await store.fetchRoleOffer();
    if (loaded) value.value = String(loaded.quota);
  } catch (err) {
    loadError.value = messageOf(err, 'What Users get could not be read.');
  }
});

const parsed = computed(() => parseAgentQuota(value.value));
const invalid = computed(() => String(value.value).trim() !== '' && parsed.value === null);
const changed = computed(() => parsed.value !== null && parsed.value !== offer.value?.quota);

const saving = ref(false);
const saveError = ref<string | null>(null);

async function save() {
  if (parsed.value === null || saving.value) return;
  saving.value = true;
  saveError.value = null;
  try {
    const saved = await store.saveRoleQuota(parsed.value);
    if (saved) {
      value.value = String(saved.quota);
      toast.success('Users updated');
    }
  } catch (err) {
    saveError.value = messageOf(err, 'The number could not be saved.');
    // A stale version means someone else changed it: show what is there now.
    void store.fetchRoleOffer().catch(() => undefined);
  } finally {
    saving.value = false;
  }
}

const templatesLine = computed(() => {
  const n = offer.value?.templatesForUsers ?? 0;
  return `${formatNumber(n)} ${n === 1 ? 'template has' : 'templates have'} the Users audience`;
});
</script>

<template>
  <Card data-role-offer-card>
    <CardHeader>
      <CardTitle>What Users get</CardTitle>
      <CardDescription>
        The agents and templates every User account starts with. A User's
        profile can change both for that account.
      </CardDescription>
    </CardHeader>
    <CardContent class="flex flex-col gap-5">
      <p v-if="loadError" class="text-sm text-destructive" role="alert">{{ loadError }}</p>
      <p v-else-if="!offer" class="text-sm text-muted-foreground">Loading…</p>

      <template v-else>
        <form class="flex flex-col gap-2" @submit.prevent="save">
          <Label for="role-offer-quota">Agents each User may create</Label>
          <div class="flex flex-wrap items-center gap-2">
            <Input
              id="role-offer-quota"
              v-model="value"
              type="number"
              inputmode="numeric"
              :min="AGENT_QUOTA_MIN"
              :max="AGENT_QUOTA_MAX"
              step="1"
              class="w-32"
              :aria-invalid="invalid || undefined"
              aria-describedby="role-offer-quota-hint"
              data-role-offer-quota
            />
            <Button type="submit" :disabled="!changed || saving" data-role-offer-save>
              {{ saving ? 'Saving…' : 'Save' }}
            </Button>
          </div>
          <p
            id="role-offer-quota-hint"
            class="text-xs"
            :class="invalid ? 'text-destructive' : 'text-muted-foreground'"
          >
            <template v-if="invalid">A whole number from {{ AGENT_QUOTA_MIN }} to {{ formatNumber(AGENT_QUOTA_MAX) }}.</template>
            <template v-else-if="offer.quota === 0">Users cannot create agents.</template>
            <template v-else>Accounts with their own number keep it.</template>
          </p>
          <p v-if="saveError" class="text-sm text-destructive" role="alert">{{ saveError }}</p>
        </form>

        <div class="flex flex-col gap-1">
          <h3 class="text-sm font-medium">Templates offered to Users</h3>
          <p class="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
            <span class="tabular-nums" data-role-offer-templates>{{ templatesLine }}</span>
            <NuxtLink to="/templates" class="text-sm underline underline-offset-4 hover:text-foreground">
              Open templates
            </NuxtLink>
          </p>
        </div>

        <div class="flex flex-col gap-2">
          <h3 class="text-sm font-medium">People who differ from the role</h3>
          <p
            v-if="!offer.differing.length"
            class="text-sm text-muted-foreground"
            data-role-offer-none
          >
            Everybody follows the role.
          </p>
          <ul v-else class="flex flex-col divide-y rounded-md border" data-role-offer-differing>
            <li
              v-for="person in offer.differing"
              :key="person.id"
              class="flex flex-wrap items-center gap-x-4 gap-y-1 px-3 py-2 text-sm"
              :data-role-offer-person="person.id"
            >
              <span class="min-w-0 flex-1 truncate">
                <NuxtLink :to="`/users/${person.id}`" class="font-medium hover:underline">
                  {{ person.name || person.email }}
                </NuxtLink>
                <span v-if="person.name && person.email" class="text-muted-foreground"> · {{ person.email }}</span>
              </span>
              <span class="shrink-0 text-xs text-muted-foreground tabular-nums">
                {{ roleOfferDiffs(person).join(', ') }}
              </span>
            </li>
          </ul>
        </div>
      </template>
    </CardContent>
  </Card>
</template>
