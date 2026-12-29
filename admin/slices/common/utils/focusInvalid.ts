import { nextTick } from 'vue';

/**
 * After a refused submit: on a long form the reason can stand off screen, and
 * the button looks dead. The browser scrolls to the field that gets the focus.
 */
export async function focusFirstInvalid(submit: Event): Promise<void> {
  const form = submit.target as HTMLElement;
  // The marks, and a folded part opened for one, are drawn first.
  await nextTick();
  form.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
}
