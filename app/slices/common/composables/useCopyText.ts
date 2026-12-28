import { onScopeDispose, ref } from 'vue';

/** How long "Copied" stays. */
const COPIED_MS = 2000;

/**
 * Copies a text and says how it went, for every copy button of the landing.
 * It counts nothing: a shell command is copied with this, the install prompt
 * with `useInstallPrompt` (RANCH-117).
 */
export function useCopyText() {
  const copied = ref(false);
  /** The browser refused: no clipboard, an insecure origin, a denied permission. */
  const failed = ref(false);
  let timer: ReturnType<typeof setTimeout> | undefined;

  function reset() {
    clearTimeout(timer);
    copied.value = false;
    failed.value = false;
  }

  async function copy(text: string): Promise<boolean> {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      reset();
      failed.value = true;
      return false;
    }
    reset();
    copied.value = true;
    timer = setTimeout(() => (copied.value = false), COPIED_MS);
    return true;
  }

  onScopeDispose(reset);

  return { copied, failed, copy, reset };
}
