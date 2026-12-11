<script setup lang="ts">
import { Layers } from 'lucide-vue-next';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '#theme/components/ui/sheet';
import { formatNumber } from '#common/utils/format';
import { templateExceptionsLine } from '#templateAccess/utils/templateAccess';

/**
 * The Templates card of a User's Access section (RANCH-62, contracts/ui.md):
 * whether the account follows the User role and how many templates that
 * gives. Opening it shows the editor in a side sheet. The face is the
 * profile's shared access card (RANCH-65).
 */
const props = defineProps<{ userId: string; firstName: string }>();

const store = useTemplateAccessStore();
const access = computed(() => store.byId(props.userId));

// Loading state from the request, content from the store (docs/state.md).
const loadError = ref<string | null>(null);
const { pending: loading } = useAsyncData(
  `admin-user-template-access-${props.userId}`,
  async () => {
    loadError.value = null;
    try {
      await store.fetchById(props.userId);
    } catch (err) {
      loadError.value = err instanceof Error && err.message ? err.message : 'The templates could not be read.';
    }
    return true;
  },
);

const open = ref(false);

// The prototype's two rows: where the list comes from, and how far this
// account departs from it.
const rows = computed(() => {
  if (!access.value) {
    const value = loading.value ? 'Loading…' : (loadError.value ?? 'The templates could not be read.');
    return [{ label: 'Templates', value, key: 'follows' }];
  }
  const exceptions = access.value.added.length + access.value.removed.length;
  return [
    { label: 'Templates', value: templateExceptionsLine(access.value), key: 'follows' },
    { label: 'Exceptions', value: exceptions ? formatNumber(exceptions) : 'None yet', key: 'exceptions' },
  ];
});
</script>

<template>
  <UserItemAccessCard
    title="Templates"
    :description="`Which templates ${firstName} can create agents from.`"
    open-label="Open templates"
    tone="lavender"
    is-new
    :rows="rows"
    data-template-access-card
    @open="open = true"
  >
    <template #icon><Layers /></template>
  </UserItemAccessCard>

  <Sheet v-model:open="open">
    <SheetContent side="right" class="w-full gap-0 overflow-y-auto sm:max-w-lg" data-template-access-sheet>
      <SheetHeader>
        <SheetTitle>Templates for {{ firstName }}</SheetTitle>
        <SheetDescription>
          The User role gives the templates with the Users audience. Add one
          it does not give, or take one away, for {{ firstName }} only.
        </SheetDescription>
      </SheetHeader>
      <div class="px-4 pb-6">
        <TemplateAccessEditor v-if="open" :user-id="userId" :first-name="firstName" />
      </div>
    </SheetContent>
  </Sheet>
</template>
