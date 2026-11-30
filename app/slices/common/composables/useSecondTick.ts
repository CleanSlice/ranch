/**
 * One clock for everything on the page that counts seconds (CLEAN-285).
 *
 * A timer per component would mean a dozen intervals that drift apart and
 * tick at different moments: the header says 0:07 while the row still says
 * 0:06. Here there is one `now`, moved once a second, and it runs only while
 * somebody is counting.
 *
 *   const now = useSecondTick(() => turnIsOpen.value);
 *
 * `active` says whether this caller needs the clock at the moment. With
 * nobody active nothing ticks; `now` is still correct when read, because it
 * is refreshed the moment a caller becomes active.
 */

const now = ref(Date.now());
let users = 0;
let timer: ReturnType<typeof setInterval> | null = null;

function start() {
  users += 1;
  now.value = Date.now();
  if (timer || !import.meta.client) return;
  timer = setInterval(() => {
    // A hidden tab is throttled by the browser anyway; skipping the write
    // keeps a background page from re-rendering for nobody.
    if (typeof document !== 'undefined' && document.hidden) return;
    now.value = Date.now();
  }, 1000);
}

function stop() {
  users = Math.max(0, users - 1);
  if (users > 0 || !timer) return;
  clearInterval(timer);
  timer = null;
}

export function useSecondTick(active: MaybeRefOrGetter<boolean> = true) {
  let counting = false;

  watch(
    () => toValue(active),
    (wanted) => {
      if (wanted && !counting) {
        counting = true;
        start();
      } else if (!wanted && counting) {
        counting = false;
        stop();
      }
    },
    { immediate: true },
  );

  onBeforeUnmount(() => {
    if (!counting) return;
    counting = false;
    stop();
  });

  // Coming back to the tab: the next tick is up to a second away.
  if (import.meta.client) {
    const onVisible = () => {
      if (!document.hidden && counting) now.value = Date.now();
    };
    document.addEventListener('visibilitychange', onVisible);
    onBeforeUnmount(() =>
      document.removeEventListener('visibilitychange', onVisible),
    );
  }

  return now;
}
