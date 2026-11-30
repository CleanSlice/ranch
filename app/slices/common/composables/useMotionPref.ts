import {
  MOTION_KEY,
  motionState,
  storedMotion,
  toggledMotion,
  type MotionStates,
} from '#common/utils/motionPref';

/**
 * The console's "pause motion" switch (CLEAN-285).
 *
 * One state for the whole page, mirrored to `html[data-motion]`, which is
 * what the indicators' styles read: with `off` nothing breathes or flips,
 * and every state is still told by its word and its form. The choice is kept
 * in the browser; with none made, the system's "reduce motion" setting
 * decides, and a change of that setting is followed while the page is open.
 *
 *   const { paused, toggle } = useMotionPref();
 */

const chosen = ref<MotionStates | null>(null);
const systemReduced = ref(false);
let wired = false;

const state = computed(() => motionState(chosen.value, systemReduced.value));

function apply() {
  if (typeof document === 'undefined') return;
  document.documentElement.dataset.motion = state.value;
}

function wire() {
  if (wired || !import.meta.client) return;
  wired = true;
  try {
    chosen.value = storedMotion(window.localStorage.getItem(MOTION_KEY));
  } catch {
    // Storage refused: the system's setting decides for this page.
  }
  const query = window.matchMedia?.('(prefers-reduced-motion: reduce)');
  if (query) {
    systemReduced.value = query.matches;
    query.addEventListener('change', (event) => {
      systemReduced.value = event.matches;
      apply();
    });
  }
  apply();
}

export function useMotionPref() {
  wire();

  function set(next: MotionStates) {
    chosen.value = next;
    try {
      window.localStorage.setItem(MOTION_KEY, next);
    } catch {
      // Not kept past this page; it still holds for it.
    }
    apply();
  }

  return {
    /** Indicator motion is paused. */
    paused: computed(() => state.value === 'off'),
    /** The switch was pressed. */
    toggle: () => set(toggledMotion(state.value)),
  };
}
