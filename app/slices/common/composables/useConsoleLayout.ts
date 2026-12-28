import { useMediaQuery } from '@vueuse/core';
import {
  CONSOLE_LAYOUT_KEY,
  defaultConsoleLayout,
  parseConsoleLayout,
  serialiseConsoleLayout,
  type ConsoleColumns,
  type IConsoleLayout,
} from '#common/utils/consoleLayout';

/**
 * The folded columns of the signed-in console (RANCH-137), one state for the
 * page, kept in the browser. Read once on the client; on the server every
 * column is open, so the first paint is the full layout.
 *
 * The widths (contracts/ui.md): from 1280 px every column; from 1024 px the
 * agents as avatars and the conversations behind a button; below that one
 * column, with the agents, the conversations and the configuration as
 * panels over the chat. The server paints the wide layout.
 *
 *   const { layout, toggle, wide, desktop, panel } = useConsoleLayout();
 */

/** Which panel is over the chat on a narrow screen. */
export type ConsolePanels = 'agents' | 'threads' | 'config';

const layout = ref<IConsoleLayout>(defaultConsoleLayout());
let wired = false;

function wire() {
  if (wired || !import.meta.client) return;
  wired = true;
  try {
    layout.value = parseConsoleLayout(window.localStorage.getItem(CONSOLE_LAYOUT_KEY));
  } catch {
    // Storage refused: every column open for this page.
  }
}

export function useConsoleLayout() {
  wire();

  function toggle(column: ConsoleColumns) {
    layout.value = { ...layout.value, [column]: !layout.value[column] };
    try {
      window.localStorage.setItem(CONSOLE_LAYOUT_KEY, serialiseConsoleLayout(layout.value));
    } catch {
      // Not kept past this page; it still holds for it.
    }
  }

  // 1280 and 1024: the prototype's three layouts, checked at 1440, 1024 and
  // 390 px. 768 falls to one column, where three would leave the chat
  // narrower than on a phone.
  const wide = useMediaQuery('(min-width: 1280px)', { ssrWidth: 1440 });
  const desktop = useMediaQuery('(min-width: 1024px)', { ssrWidth: 1440 });
  const panel = useState<ConsolePanels | null>('console:panel', () => null);

  return { layout: readonly(layout), toggle, wide, desktop, panel };
}
