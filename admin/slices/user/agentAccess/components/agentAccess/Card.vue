<script setup lang="ts">
import { Bot } from 'lucide-vue-next';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '#theme/components/ui/sheet';
import { formatNumber } from '#common/utils/format';
import { AssistantAccessRefusal } from '#assistantAccess/domain';
import { accountSummary } from '#assistantAccess/utils/assistantAccess';
import {
  accessManagement,
  managedBySummary,
  outcomeSummary,
} from '#agentAccess/utils/outcome';

/**
 * The Agent access card of a profile's Access section (RANCH-65): what the
 * account's lists come to and what the Ranch assistant offers it, in two
 * rows. Opening it shows the editor, unchanged, in a side sheet.
 *
 * Asks only what the editor would ask: the lists of an account the viewer
 * may edit, the assistant setting of one the API reads to them.
 */
const props = defineProps<{ userId: string; firstName: string }>();

const auth = useAuthStore();
const userStore = useUserStore();
const accessStore = useAgentAccessStore();
const assistantStore = useAssistantAccessStore();

const target = computed(() => userStore.byId(props.userId));
const management = computed(() =>
  target.value ? accessManagement(auth.user, target.value) : 'none',
);
const editable = computed(() => management.value === 'editable');
const showsAssistant = computed(() => editable.value || auth.user?.role === 'Owner');

const access = computed(() => accessStore.byId(props.userId));
const assistant = computed(() => assistantStore.accountOf(props.userId));

// Loading state from the requests, content from the stores (docs/state.md).
const accessFailed = ref(false);
const assistantHidden = ref(false);
const { pending: loading } = useAsyncData(
  `admin-user-access-summary-${props.userId}`,
  async () => {
    accessFailed.value = false;
    await Promise.all([
      editable.value
        ? accessStore.fetchById(props.userId).catch(() => {
            accessFailed.value = true;
          })
        : null,
      showsAssistant.value
        ? assistantStore.fetchAccount(props.userId).catch((err) => {
            // Not the viewer's to see: the row is left out, as the editor does.
            assistantHidden.value = err instanceof AssistantAccessRefusal && err.status === 403;
          })
        : null,
    ]);
    return true;
  },
  { watch: [editable, showsAssistant] },
);

const rows = computed(() => {
  let agents: string;
  if (!editable.value) agents = managedBySummary(management.value);
  else if (access.value) agents = outcomeSummary(access.value.visibleOutcome, access.value.hasEntriesOutsideView);
  else agents = loading.value && !accessFailed.value ? 'Loading…' : 'Could not be read';

  const list: { label: string; value: string; key: string; tone?: 'warning' }[] = [
    {
      label: 'Agents',
      value: agents,
      key: 'agents',
      tone: access.value?.needsReview || access.value?.visibleOutcome.kind === 'none' ? 'warning' : undefined,
    },
  ];
  if (showsAssistant.value && !assistantHidden.value) {
    list.push({
      label: 'Ranch assistant',
      value: assistant.value
        ? accountSummary(assistant.value, formatNumber)
        : loading.value
          ? 'Loading…'
          : 'Could not be read',
      key: 'assistant',
    });
  }
  return list;
});

const open = ref(false);
</script>

<template>
  <UserItemAccessCard
    title="Agent access"
    :description="`Which agents ${firstName} can chat with, and how much the Ranch assistant can do for them.`"
    open-label="Open agent access"
    tone="peach"
    :rows="rows"
    data-agent-access-summary
    @open="open = true"
  >
    <template #icon><Bot /></template>
  </UserItemAccessCard>

  <Sheet v-model:open="open">
    <SheetContent side="right" class="w-full gap-0 overflow-y-auto sm:max-w-xl" data-agent-access-sheet>
      <SheetHeader>
        <SheetTitle>Agent access for {{ firstName }}</SheetTitle>
        <SheetDescription>
          Which agents {{ firstName }} can chat with, and how much the Ranch
          assistant can do for them.
        </SheetDescription>
      </SheetHeader>
      <div class="px-4 pb-6">
        <AgentAccessEditor v-if="open" :user-id="userId" />
      </div>
    </SheetContent>
  </Sheet>
</template>
