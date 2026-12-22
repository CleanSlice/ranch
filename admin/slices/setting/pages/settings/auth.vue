<script setup lang="ts">
import { Button } from '#theme/components/ui/button';
import { Checkbox } from '#theme/components/ui/checkbox';
import { Label } from '#theme/components/ui/label';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '#theme/components/ui/card';
import { compareText, formatClockSeconds } from '#common/utils/format';
import { createFormSeed } from '#common/utils/formSeed';
import {
  OWNER_ONLY_REGISTRATION_TEXT,
  settingLockedFor,
} from '#setting/utils/ownerOnlySettings';
import {
  SIGNUP_ACCESS_KEY,
  SIGNUP_ACCESS_OPTIONS,
  signupAccessFrom,
  signupAccessValue,
  type ISignupAccess,
  type SignupAccessMode,
} from '#setting/utils/signupAccess';

const settingStore = useSettingStore();
// Not waited for (RANCH-40): the page is on screen at once, and the switch
// takes the saved value when the answer arrives, see below.
const { status, refresh: reload } = useAsyncData('admin-settings-auth', () => settingStore.fetchAll(), {
  lazy: true,
});
// The saved value is known once the request has answered, or when the store
// already holds settings from another page of this session.
const loaded = computed(
  () => status.value === 'success' || settingStore.settings.length > 0,
);

const SETTING_GROUP = 'auth';
const SETTING_KEY = 'registration_enabled';

// Whether strangers may make accounts here is the Owner's to decide
// (RANCH-79). Anybody else sees the switch as it is set and cannot move it;
// the API refuses the write either way.
const authStore = useAuthStore();
const locked = computed(() =>
  settingLockedFor(authStore.user?.role, SETTING_GROUP, SETTING_KEY),
);

function loadInitial(): boolean {
  const v = settingStore.get(SETTING_GROUP, SETTING_KEY)?.value;
  return v === true || v === 'true';
}

const registrationEnabled = ref<boolean>(loadInitial());

// What a stranger who signs up reaches (RANCH-85). Unset is no agents.
function loadSignupAccess(): ISignupAccess {
  return signupAccessFrom(settingStore.get(SIGNUP_ACCESS_KEY.group, SIGNUP_ACCESS_KEY.name)?.value);
}
const signupAccess = ref<ISignupAccess>(loadSignupAccess());
const drawnSignup = JSON.stringify(signupAccess.value);
function setSignupMode(value: unknown) {
  if (value !== 'none' && value !== 'only' && value !== 'all') return;
  signupAccess.value = { ...signupAccess.value, mode: value as SignupAccessMode };
}
function toggleSignupAgent(agentId: string, on: boolean) {
  const ids = signupAccess.value.agentIds.filter((id) => id !== agentId);
  signupAccess.value = { ...signupAccess.value, agentIds: on ? [...ids, agentId] : ids };
}
const signupLocked = computed(() =>
  settingLockedFor(authStore.user?.role, SIGNUP_ACCESS_KEY.group, SIGNUP_ACCESS_KEY.name),
);

// The agents to tick, by name. Read only for this list; the store keeps them.
const agentStore = useAgentStore();
const { agents } = storeToRefs(agentStore);
useAsyncData('admin-settings-auth-agents', () => agentStore.fetchAll(), { lazy: true });
const agentChoices = computed(() =>
  [...agents.value].sort((a, b) => compareText(a.name, b.name)),
);
// A listed agent that was removed since is not shown, and not saved again.
const listedMissing = computed(
  () => signupAccess.value.agentIds.filter((id) => !agents.value.some((a) => a.id === id)).length,
);
// The switch is drawn from what the store holds now, which may be nothing
// yet. When the answer arrives it takes the saved value, once, unless the
// operator has already moved it.
const drawn = registrationEnabled.value;
const seed = createFormSeed<string>();
watch(
  status,
  (now) => {
    if (now !== 'success' || !seed.shouldSeed('auth')) return;
    if (registrationEnabled.value === drawn) registrationEnabled.value = loadInitial();
    if (JSON.stringify(signupAccess.value) === drawnSignup) signupAccess.value = loadSignupAccess();
    seed.markSeeded('auth');
  },
  { immediate: true },
);
const saving = ref(false);
const savedAt = ref<string | null>(null);
const errorMessage = ref<string | null>(null);

async function onSave() {
  if (locked.value) return;
  saving.value = true;
  errorMessage.value = null;
  try {
    await settingStore.upsert(
      SETTING_GROUP,
      SETTING_KEY,
      registrationEnabled.value ? 'true' : 'false',
      'string',
    );
    const known = new Set(agents.value.map((a) => a.id));
    await settingStore.upsert(
      SIGNUP_ACCESS_KEY.group,
      SIGNUP_ACCESS_KEY.name,
      signupAccessValue({
        ...signupAccess.value,
        agentIds: signupAccess.value.agentIds.filter((id) => known.has(id)),
      }),
      'json',
    );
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
  <div class="flex flex-col gap-6" :data-load-state="loaded ? 'shown' : 'loading'">
    <Card>
      <CardHeader>
        <CardTitle>Authentication</CardTitle>
        <CardDescription>
          Controls who can sign in and create accounts on the public app.
        </CardDescription>
      </CardHeader>
      <CardContent class="grid max-w-xl gap-4">
        <label class="flex items-start gap-3" for="auth-registration">
          <Checkbox
            id="auth-registration"
            :model-value="registrationEnabled"
            :disabled="locked"
            @update:model-value="(v: boolean | 'indeterminate') => (registrationEnabled = v === true)"
          />
          <div class="grid gap-1">
            <Label for="auth-registration" class="cursor-pointer">
              Allow self-service registration
            </Label>
            <p class="text-xs text-muted-foreground">
              When enabled, anyone can create a User account via the
              <code>/register</code> page. New accounts get the
              <code>User</code> role by default — promote to Admin/Owner here
              afterwards.
            </p>
            <p class="text-xs text-muted-foreground/70">auth/registration_enabled</p>
          </div>
        </label>
      </CardContent>
    </Card>

    <Card data-signup-access>
      <CardHeader>
        <CardTitle>What a new sign-up reaches</CardTitle>
        <CardDescription>
          Agents an account that signed itself up can chat with. Accounts you
          create in Users follow your own access instead. Changing this later
          changes nobody who already signed up. The landing page's demo agent
          stays open to everyone.
        </CardDescription>
      </CardHeader>
      <CardContent class="grid max-w-xl gap-4">
        <RadioGroup
          :model-value="signupAccess.mode"
          :disabled="signupLocked"
          class="grid gap-3"
          @update:model-value="setSignupMode"
        >
          <label
            v-for="option in SIGNUP_ACCESS_OPTIONS"
            :key="option.value"
            :for="`signup-access-${option.value}`"
            class="flex cursor-pointer items-start gap-3"
            :data-signup-access-option="option.value"
          >
            <RadioGroupItem :id="`signup-access-${option.value}`" :value="option.value" class="mt-0.5" />
            <span class="grid gap-1">
              <span class="text-sm font-medium">{{ option.label }}</span>
              <span class="text-xs text-muted-foreground">{{ option.hint }}</span>
            </span>
          </label>
        </RadioGroup>

        <div
          v-if="signupAccess.mode === 'only'"
          class="grid max-h-72 gap-2 overflow-y-auto rounded-md border p-3"
          data-signup-access-agents
        >
          <p v-if="!agentChoices.length" class="text-xs text-muted-foreground">No agents yet.</p>
          <label
            v-for="agent in agentChoices"
            :key="agent.id"
            :for="`signup-agent-${agent.id}`"
            class="flex cursor-pointer items-center gap-2 text-sm"
          >
            <Checkbox
              :id="`signup-agent-${agent.id}`"
              :model-value="signupAccess.agentIds.includes(agent.id)"
              :disabled="signupLocked"
              @update:model-value="(v: boolean | 'indeterminate') => toggleSignupAgent(agent.id, v === true)"
            />
            <span class="truncate">{{ agent.name }}</span>
          </label>
          <p v-if="listedMissing" class="text-xs text-muted-foreground">
            {{ listedMissing === 1 ? 'One listed agent no longer exists' : `${listedMissing} listed agents no longer exist` }}
            and will be dropped on save.
          </p>
        </div>
        <p class="text-xs text-muted-foreground/70">auth/signup_agent_access</p>
      </CardContent>
    </Card>

    <AccessNote v-if="locked" data-settings-owner-only>
      {{ OWNER_ONLY_REGISTRATION_TEXT }}
    </AccessNote>

    <div class="flex items-center gap-3">
      <!-- No save before the saved value is known (RANCH-40): it would write
           the switch as drawn over whatever is stored. -->
      <Button v-if="!locked" :disabled="saving || !loaded" @click="onSave">
        {{ saving ? 'Saving…' : 'Save changes' }}
      </Button>
      <span
        v-if="!loaded && status === 'error'"
        role="alert"
        class="flex items-center gap-2 text-xs text-destructive"
        data-load-state="failed"
      >
        The saved value could not be loaded.
        <button type="button" class="font-medium underline underline-offset-2" @click="reload()">
          Try again
        </button>
      </span>
      <span v-else-if="!loaded" class="text-xs text-muted-foreground">Loading saved value…</span>
      <span v-if="savedAt" class="text-xs text-muted-foreground">
        Saved at {{ savedAt }}
      </span>
      <span v-if="errorMessage" class="text-xs text-destructive">
        {{ errorMessage }}
      </span>
    </div>
  </div>
</template>
