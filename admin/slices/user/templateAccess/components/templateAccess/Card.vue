<script setup lang="ts">
import { Button } from '#theme/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '#theme/components/ui/card';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '#theme/components/ui/sheet';
import {
  templateCountLine,
  templateExceptionsLine,
} from '#templateAccess/utils/templateAccess';

/**
 * The Templates card of a User's Access section (RANCH-62, contracts/ui.md):
 * whether the account follows the User role and how many templates that
 * gives. Opening it shows the editor in a side sheet.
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
</script>

<template>
  <Card data-template-access-card>
    <CardHeader>
      <CardTitle>Templates</CardTitle>
      <CardDescription>Which templates {{ firstName }} can create agents from.</CardDescription>
    </CardHeader>
    <CardContent class="flex flex-col gap-3">
      <p v-if="!access && loading" class="text-sm text-muted-foreground">Loading…</p>
      <p v-else-if="!access" class="text-sm text-destructive" role="alert">
        {{ loadError ?? 'The templates could not be read.' }}
      </p>
      <template v-else>
        <div class="flex flex-col gap-0.5">
          <p class="text-sm font-medium" data-template-access-follows>{{ templateExceptionsLine(access) }}</p>
          <p class="text-sm text-muted-foreground tabular-nums" data-template-access-count>
            {{ templateCountLine(access) }}
          </p>
        </div>
        <div>
          <Button variant="outline" size="sm" data-template-access-open @click="open = true">
            Change templates
          </Button>
        </div>
      </template>
    </CardContent>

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
  </Card>
</template>
