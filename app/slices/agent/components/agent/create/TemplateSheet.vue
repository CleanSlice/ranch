<script setup lang="ts">
import type { ITemplateCard } from '#template/domain/templateCard.types';

/**
 * The Details button of an offered template and the panel it opens
 * (RANCH-117). The form stays behind it with what was typed, and closing
 * brings the focus back to the button.
 */
defineProps<{ template: ITemplateCard }>();
defineEmits<{ use: [] }>();
</script>

<template>
  <Sheet>
    <SheetTrigger as-child>
      <button
        type="button"
        class="inline-flex h-9 items-center rounded-lg px-2 text-[13px] font-medium text-muted-foreground transition hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-primary"
        :aria-label="`${$t('create.details')}: ${template.name}`"
        data-template-details-open
      >
        {{ $t('create.details') }}
      </button>
    </SheetTrigger>

    <!-- Full width on a phone, a column beside the form otherwise. No
         description element: the title says what this is. -->
    <SheetContent
      side="right"
      class="w-full gap-0 sm:max-w-lg"
      :close-label="$t('create.close')"
      :aria-describedby="undefined"
      data-template-sheet
    >
      <SheetHeader class="shrink-0 border-b px-5 py-4 pr-12">
        <!-- The focus starts at the button, past the name in the text. -->
        <SheetTitle class="text-sm">{{ $t('create.details') }}<span class="sr-only">: {{ template.name }}</span></SheetTitle>
      </SheetHeader>

      <div class="min-h-0 flex-1 overflow-y-auto">
        <TemplateDetails :template="template" class="p-5">
          <template #action>
            <!-- Stands after the needs; while that place is below the fold,
                 it waits at the panel's bottom edge. -->
            <div class="sticky bottom-0 -my-3 bg-background py-3">
              <SheetClose as-child>
                <button
                  type="button"
                  class="inline-flex w-full items-center justify-center rounded-full bg-primary px-5 py-3 text-sm font-semibold text-primary-foreground transition hover:opacity-95 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
                  data-template-use
                  @click="$emit('use')"
                >
                  {{ $t('create.use_template') }}
                </button>
              </SheetClose>
            </div>
          </template>
        </TemplateDetails>
      </div>
    </SheetContent>
  </Sheet>
</template>
