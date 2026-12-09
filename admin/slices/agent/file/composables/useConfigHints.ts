/**
 * The runtime defaults of agent.config.json at the end of each key's line
 * (RANCH-52): `// default 16384 · longest reply`, grey when the file sets the
 * default, amber when it sets another value, red for a key the runtime does
 * not read. Drawn by Monaco as injected text, so the file is never touched:
 * it stays the plain JSON the runtime parses.
 */
import type * as Monaco from 'monaco-editor';
import { configHints, type ConfigHintKind } from '#agentFile/utils/agentConfigDefaults';

const STYLE_ID = 'ranch-config-hints';

// Injected text takes a class name only, so its look is a global stylesheet,
// added once. The console's dark mode is the `dark` class on <html>.
const CSS = `
.cfg-hint { font-style: italic; color: #8a8f98; }
.cfg-hint--changed { color: #b45309; }
.cfg-hint--unknown { color: #dc2626; }
html.dark .cfg-hint { color: #7d8590; }
html.dark .cfg-hint--changed { color: #fbbf24; }
html.dark .cfg-hint--unknown { color: #f87171; }
`;

function ensureStyle(): void {
  if (typeof document === 'undefined' || document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = CSS;
  document.head.appendChild(style);
}

const CLASS: Record<ConfigHintKind, string> = {
  default: 'cfg-hint',
  note: 'cfg-hint',
  changed: 'cfg-hint cfg-hint--changed',
  unknown: 'cfg-hint cfg-hint--unknown',
};

/**
 * Keeps the hints of `editor` in step with its text while `enabled()` says
 * the open file is an agent.config.json. Dispose to remove them.
 */
export function attachConfigHints(
  monaco: typeof Monaco,
  editor: Monaco.editor.IStandaloneCodeEditor,
  enabled: () => boolean,
): Monaco.IDisposable {
  ensureStyle();
  const collection = editor.createDecorationsCollection();
  let timer: ReturnType<typeof setTimeout> | null = null;

  function update(): void {
    const model = editor.getModel();
    if (!model || !enabled()) {
      collection.clear();
      return;
    }
    const lines = model.getLineCount();
    collection.set(
      configHints(model.getValue())
        .filter((h) => h.line <= lines)
        .map((h) => ({
          range: new monaco.Range(h.line, 1, h.line, model.getLineMaxColumn(h.line)),
          options: {
            after: {
              content: `  // ${h.text}`,
              inlineClassName: CLASS[h.kind],
              cursorStops: monaco.editor.InjectedTextCursorStops.None,
            },
            hoverMessage: { value: h.detail },
          },
        })),
    );
  }

  function later(): void {
    if (timer) clearTimeout(timer);
    timer = setTimeout(update, 150);
  }

  const listeners = [
    editor.onDidChangeModel(() => update()),
    editor.onDidChangeModelContent(() => later()),
  ];
  update();

  return {
    dispose() {
      if (timer) clearTimeout(timer);
      for (const l of listeners) l.dispose();
      collection.clear();
    },
  };
}
