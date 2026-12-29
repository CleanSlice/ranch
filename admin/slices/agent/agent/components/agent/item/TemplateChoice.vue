<script setup lang="ts">
import type { ITemplateData } from '#template/domain';

/**
 * What a new agent starts from (RANCH-117): cards that say what each template
 * is for, and a sheet with the rest of it. Both layouts of the form use it.
 */
const model = defineModel<string>({ required: true });
const props = defineProps<{ templates: ITemplateData[] }>();

const open = ref(false);
// Kept when the sheet closes, so that it does not go empty while it slides out.
const shownId = ref('');
const shown = computed(() => props.templates.find((t) => t.id === shownId.value));

function openDetails(id: string) {
  shownId.value = id;
  open.value = true;
}

function pickShown() {
  model.value = shownId.value;
  open.value = false;
}

// The cards are one Tab stop, the chosen one, and the arrows move the choice:
// what "radio" promises, and no Tab through every template to pass them.
const tabStop = computed(
  () => (props.templates.find((t) => t.id === model.value) ?? props.templates[0])?.id,
);
const ARROWS: Record<string, number> = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 };

function onArrow(event: KeyboardEvent) {
  const step = ARROWS[event.key];
  if (!step || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
  const cards = [...(event.currentTarget as HTMLElement).querySelectorAll<HTMLElement>('[role="radio"]')];
  const at = cards.indexOf(event.target as HTMLElement);
  if (at === -1) return;
  event.preventDefault();
  const next = cards[(at + step + cards.length) % cards.length];
  next.focus();
  next.click();
}
</script>

<template>
  <div
    class="grid grid-cols-[repeat(auto-fill,minmax(min(100%,15rem),1fr))] gap-3.5"
    role="radiogroup"
    aria-label="Template"
    @keydown="onArrow"
  >
    <div v-for="template in templates" :key="template.id" class="relative">
      <button
        type="button"
        role="radio"
        :aria-checked="model === template.id"
        :tabindex="tabStop === template.id ? 0 : -1"
        class="group block h-full w-full rounded-[14px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-card"
        data-template-card
        :data-template-id="template.id"
        @click="model = template.id"
      >
        <!-- The space under the text is for "Details", which stands beside
             this button: a button cannot hold another one. -->
        <TemplateCard
          :template="template"
          class="pb-10"
          :class="model === template.id ? 'border-primary ring-1 ring-primary' : 'transition-colors group-hover:border-foreground/20'"
        />
        <span
          class="absolute bottom-4 right-4 flex size-4 items-center justify-center rounded-full border"
          :class="model === template.id ? 'border-primary bg-primary' : 'border-muted-foreground/40'"
          aria-hidden="true"
        >
          <span v-if="model === template.id" class="size-1.5 rounded-full bg-primary-foreground" />
        </span>
      </button>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        class="absolute bottom-2 left-[9px] px-2 text-[13px]"
        :aria-label="`Details: ${template.name}`"
        data-template-details-open
        @click="openDetails(template.id)"
      >
        Details
      </Button>
    </div>
  </div>

  <Sheet v-model:open="open">
    <SheetContent
      side="right"
      class="w-full gap-0 sm:max-w-lg"
      :aria-describedby="undefined"
      data-template-sheet
    >
      <SheetHeader class="shrink-0 border-b pr-12">
        <!-- The focus starts at the button, past the name in the text. -->
        <SheetTitle>Template details<span class="sr-only">: {{ shown?.name }}</span></SheetTitle>
      </SheetHeader>
      <div class="min-h-0 flex-1 overflow-y-auto px-4 py-5">
        <TemplateDetails v-if="shown" :template="shown">
          <template #action>
            <!-- Waits at the bottom edge while its place is below the fold. -->
            <div class="sticky bottom-0 -my-3 bg-background py-3">
              <Button class="w-full" data-template-use @click="pickShown">Use this template</Button>
            </div>
          </template>
        </TemplateDetails>
      </div>
    </SheetContent>
  </Sheet>
</template>
