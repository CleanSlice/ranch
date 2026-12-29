<script setup lang="ts">
import { Button } from '#theme/components/ui/button';
import { Label } from '#theme/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '#theme/components/ui/select';
import { compareText } from '#common/utils/format';
import {
  TemplateAccessRefusal,
  TemplateAccessRefusalCodes,
  TemplateRemovalHasAgents,
  type ITemplateRemovalAgent,
  type TemplateRemovalAgents,
} from '#templateAccess/domain';
import {
  addTemplate,
  clearAddedTemplate,
  clearRemovedTemplate,
  isTemplateDraftDirty,
  takeTemplateAway,
  templateDraftOf,
  templateRowsOf,
  type ITemplateDraft,
} from '#templateAccess/utils/templateAccess';

/**
 * Which templates one User may build agents from, and the changes to it
 * (RANCH-62, specs/048 Story 1-2, contracts/ui.md "Templates").
 *
 * The record lives in the templateAccess store; the only thing kept here is
 * what the person has chosen and not saved, which is a form, not a copy.
 * The picker offers the templates the template store holds, which are the
 * ones the signed-in person can see: an Admin hands out only those. Every
 * rule is the server's; its refusal is shown as received.
 */
const props = defineProps<{ userId: string; firstName: string }>();

const store = useTemplateAccessStore();
const templateStore = useTemplateStore();

const access = computed(() => store.byId(props.userId));

const draft = ref<ITemplateDraft>({ added: [], removed: [] });
watch(
  access,
  (record) => {
    if (record) draft.value = templateDraftOf(record);
  },
  { immediate: true },
);

const loadError = ref<string | null>(null);
onMounted(async () => {
  try {
    await templateStore.fetchAll();
  } catch (err) {
    loadError.value = err instanceof Error && err.message ? err.message : 'The templates could not be read.';
  }
});

function known(id: string) {
  const t = templateStore.byId(id);
  return t ? { name: t.name, audience: t.audience } : undefined;
}

const rows = computed(() =>
  access.value ? templateRowsOf(access.value, draft.value, known) : { gets: [], taken: [] },
);
const dirty = computed(() => (access.value ? isTemplateDraftDirty(access.value, draft.value) : false));

// What can still be given: every template the viewer sees that the account
// would not get, taken-away ones included (adding one gives it back). The
// assistant's own is nobody else's to build from (RANCH-117).
const options = computed(() => {
  const gets = new Set(rows.value.gets.map((r) => r.id));
  return templateStore.templates
    .filter((t) => !t.assistantOwn && !gets.has(t.id))
    .slice()
    .sort((a, b) => compareText(a.name, b.name));
});

const pick = ref<string>('');
function onPick(value: unknown) {
  if (typeof value !== 'string' || !value || !access.value) return;
  draft.value = addTemplate(access.value, draft.value, value);
  pick.value = '';
  touched();
}

function onTakeAway(id: string) {
  if (!access.value) return;
  draft.value = takeTemplateAway(access.value, draft.value, id);
  touched();
}
function onClearAdded(id: string) {
  draft.value = clearAddedTemplate(draft.value, id);
  touched();
}
function onClearRemoved(id: string) {
  draft.value = clearRemovedTemplate(draft.value, id);
  touched();
}

const saving = ref(false);
const saveError = ref<string | null>(null);
const reloaded = ref(false);
const warningAgents = ref<ITemplateRemovalAgent[]>([]);
const warningOpen = ref(false);

function touched() {
  saveError.value = null;
  reloaded.value = false;
}

function discard() {
  if (access.value) draft.value = templateDraftOf(access.value);
  touched();
}

async function save(agents?: TemplateRemovalAgents) {
  const current = access.value;
  if (!current || saving.value) return;
  saving.value = true;
  touched();
  try {
    await store.save(props.userId, {
      added: draft.value.added,
      removed: draft.value.removed,
      version: current.version,
      ...(agents ? { agents } : {}),
    });
    warningOpen.value = false;
  } catch (err) {
    if (err instanceof TemplateRemovalHasAgents && !agents) {
      warningAgents.value = err.agents;
      warningOpen.value = true;
      return;
    }
    warningOpen.value = false;
    saveError.value = err instanceof Error && err.message ? err.message : 'The templates could not be saved.';
    if (err instanceof TemplateAccessRefusal && err.code === TemplateAccessRefusalCodes.Changed) {
      // Somebody else saved first: the lists are read again.
      try {
        await store.fetchById(props.userId);
        reloaded.value = true;
      } catch {
        // The refusal above already says what went wrong.
      }
    }
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <div class="flex flex-col gap-5" data-template-access-editor>
    <p v-if="!access" class="text-sm text-muted-foreground">Loading templates…</p>

    <template v-else>
      <section class="flex flex-col gap-2" aria-labelledby="template-access-gets">
        <h3 id="template-access-gets" class="text-sm font-medium">What {{ firstName }} gets</h3>
        <ul
          v-if="rows.gets.length"
          class="flex flex-col divide-y rounded-md border text-sm"
          data-template-access-gets
        >
          <li
            v-for="row in rows.gets"
            :key="row.id"
            class="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2"
            :class="{ 'bg-muted/50': row.pending }"
            :data-template-access-row="row.id"
          >
            <span class="min-w-0 flex-1 truncate font-medium">{{ row.name }}</span>
            <TemplateAudienceBadge :audience="row.audience" />
            <span class="shrink-0 text-xs text-muted-foreground">
              {{ row.source === 'added' ? 'Added' : 'From the role' }}<template v-if="row.pending"> · not saved</template>
            </span>
            <p v-if="row.unneeded" class="basis-full text-xs text-amber-700 dark:text-amber-300">
              Added for {{ firstName }}, but the role gives it now: this exception is no longer needed.
            </p>
            <span class="flex shrink-0 gap-1">
              <Button
                v-if="row.unneeded"
                variant="ghost"
                size="sm"
                :disabled="saving"
                @click="onClearAdded(row.id)"
              >
                Clear exception
              </Button>
              <Button
                v-if="row.source === 'added' && !row.unneeded"
                variant="ghost"
                size="sm"
                :disabled="saving"
                :aria-label="`Clear the exception for ${row.name}`"
                @click="onClearAdded(row.id)"
              >
                Clear
              </Button>
              <Button
                v-else
                variant="ghost"
                size="sm"
                :disabled="saving"
                :aria-label="`Take ${row.name} away`"
                @click="onTakeAway(row.id)"
              >
                Take away
              </Button>
            </span>
          </li>
        </ul>
        <p
          v-else
          class="rounded-md border border-dashed p-4 text-center text-sm text-muted-foreground"
          data-template-access-none
        >
          {{ firstName }} gets no template.
        </p>
      </section>

      <section v-if="rows.taken.length" class="flex flex-col gap-2" aria-labelledby="template-access-taken">
        <h3 id="template-access-taken" class="text-sm font-medium">Taken away</h3>
        <ul class="flex flex-col divide-y rounded-md border text-sm" data-template-access-taken>
          <li
            v-for="row in rows.taken"
            :key="row.id"
            class="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2"
            :class="{ 'bg-muted/50': row.pending }"
            :data-template-access-taken-row="row.id"
          >
            <span class="min-w-0 flex-1 truncate font-medium line-through decoration-muted-foreground/60">{{ row.name }}</span>
            <TemplateAudienceBadge :audience="row.audience" />
            <span v-if="row.pending" class="shrink-0 text-xs text-muted-foreground">not saved</span>
            <p v-if="row.unneeded" class="basis-full text-xs text-amber-700 dark:text-amber-300">
              The role no longer gives it: this exception is no longer needed.
            </p>
            <Button
              variant="ghost"
              size="sm"
              :disabled="saving"
              :aria-label="`Clear the exception for ${row.name}`"
              @click="onClearRemoved(row.id)"
            >
              {{ row.unneeded ? 'Clear exception' : 'Give back' }}
            </Button>
          </li>
        </ul>
      </section>

      <div class="grid gap-2">
        <Label for="template-access-add">Add a template</Label>
        <Select :model-value="pick" :disabled="saving || !options.length" @update:model-value="onPick">
          <SelectTrigger id="template-access-add" class="w-full" data-template-access-add>
            <SelectValue :placeholder="options.length ? 'Choose a template' : 'No other template to add'" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem v-for="t in options" :key="t.id" :value="t.id">
              {{ t.name }}
            </SelectItem>
          </SelectContent>
        </Select>
        <p v-if="loadError" class="text-xs text-destructive">{{ loadError }}</p>
      </div>

      <div class="flex flex-col gap-2">
        <div class="flex items-center gap-3">
          <Button :disabled="!dirty || saving" data-template-access-save @click="save()">
            {{ saving ? 'Saving…' : 'Save templates' }}
          </Button>
          <Button v-if="dirty" variant="ghost" :disabled="saving" @click="discard">Discard</Button>
        </div>
        <p v-if="saveError" class="text-sm text-destructive" role="alert" data-template-access-error>
          {{ saveError }}
        </p>
        <p v-if="reloaded" class="text-xs text-muted-foreground">
          Someone else changed these templates. The lists now show what is saved; make your change again.
        </p>
      </div>
    </template>

    <TemplateAccessAgentsWarning
      :open="warningOpen"
      :agents="warningAgents"
      :first-name="firstName"
      :busy="saving"
      @cancel="warningOpen = false"
      @keep="save('keep')"
      @deny="save('deny')"
    />
  </div>
</template>
