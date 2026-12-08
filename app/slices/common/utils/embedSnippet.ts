/**
 * The embed code the landing's "Put it on your site" panel writes (RANCH-48).
 *
 * Pure: a configuration in, lines of code out. Everything here was checked
 * against the Bridle docs and the live addresses on 2026-12-08, and the
 * panel offers nothing they do not have:
 *
 *  - the script comes from the Bridle CDN (`latest.js`, `v0.js`) or from
 *    jsDelivr; an exact version exists on jsDelivr only, and a Ranch API
 *    does not serve the SDK, so "from your Ranch" is not a source;
 *  - `placeholder` is an attribute of the script tag and not an option of
 *    `init()`;
 *  - there is no attribute for the colour scheme, the corner or the offset:
 *    the widget follows the visitor's light or dark setting, and its place
 *    is CSS on the `bridle-chat` element.
 */

export type EmbedAccesses = 'public' | 'private';
export type EmbedSources = 'cdn' | 'jsdelivr';
export type EmbedVersions = 'latest' | 'major' | 'pinned';
export type EmbedModes = 'inline' | 'floating';
export type EmbedCorners = 'right' | 'left';
export type EmbedFonts = 'system' | 'geist' | 'inter' | 'serif';
export type EmbedIcons = 'builtin' | 'spark' | 'layers' | 'help';
export type EmbedOutputs = 'script' | 'init' | 'css' | 'token';

/** The colours of the widget, by the CSS variable that carries each. */
export const EMBED_COLORS = [
  '--bridle-primary',
  '--bridle-primary-fg',
  '--bridle-bg',
  '--bridle-fg',
  '--bridle-muted',
  '--bridle-bubble-bg',
  '--bridle-border',
] as const;
export type EmbedColors = (typeof EMBED_COLORS)[number];

/**
 * The five that differ between the widget's light and dark palette. Changing
 * one writes all five: a dark panel with the light palette's text on it is
 * what a visitor with the other setting would otherwise get.
 */
export const EMBED_SCHEME_COLORS: readonly EmbedColors[] = [
  '--bridle-bg',
  '--bridle-fg',
  '--bridle-muted',
  '--bridle-bubble-bg',
  '--bridle-border',
];

export interface IEmbedConfig {
  apiUrl: string;
  agentId: string;
  access: EmbedAccesses;
  source: EmbedSources;
  version: EmbedVersions;
  mode: EmbedModes;
  mount: string;
  corner: EmbedCorners;
  offset: number;
  colors: Record<EmbedColors, string>;
  radius: number;
  font: EmbedFonts;
  fabIcon: EmbedIcons;
  title: string;
  placeholder: string;
  greeting: string;
  greetingDelay: number;
  emptyAvatar: string;
  emptyTitle: string;
  emptySubtitle: string;
  suggestions: string[];
  prompt: string;
  customCss: string;
  stylesheet: string;
}

/** The newest release on npm when this was written; the exact version offered. */
export const EMBED_PINNED_VERSION = '0.17.0';
/** What the agent id field holds until the visitor puts their own there. */
export const EMBED_AGENT_PLACEHOLDER = 'agent-…';

/** The widget's own dark palette: what a field shows while it is untouched. */
const BRIDLE_DARK: Record<EmbedColors, string> = {
  '--bridle-primary': '#0070f3',
  '--bridle-primary-fg': '#ffffff',
  '--bridle-bg': '#0f172a',
  '--bridle-fg': '#f1f5f9',
  '--bridle-muted': '#94a3b8',
  '--bridle-bubble-bg': '#1e293b',
  '--bridle-border': '#334155',
};

/** What the widget does when the snippet says nothing. */
export const EMBED_DEFAULTS: IEmbedConfig = {
  apiUrl: 'https://api.your-ranch.example.com',
  agentId: EMBED_AGENT_PLACEHOLDER,
  access: 'public',
  source: 'cdn',
  version: 'latest',
  mode: 'floating',
  mount: '#bridle-chat',
  corner: 'right',
  offset: 20,
  colors: { ...BRIDLE_DARK },
  radius: 14,
  font: 'system',
  fabIcon: 'builtin',
  title: 'Agent Chat',
  placeholder: 'Type a message...',
  greeting: '',
  greetingDelay: 3000,
  emptyAvatar: '',
  emptyTitle: '',
  emptySubtitle: '',
  suggestions: [],
  prompt: '',
  customCss: '',
  stylesheet: '',
};

/** The look of the chat on the landing, as changes from the defaults. */
export const EMBED_RANCH_LOOK = {
  colors: {
    '--bridle-primary': '#f5a16b',
    '--bridle-primary-fg': '#1a1421',
    '--bridle-bg': '#130e19',
    '--bridle-fg': '#f8f5fa',
    '--bridle-muted': '#a9a0b2',
    '--bridle-bubble-bg': '#241c2b',
    '--bridle-border': '#3a3142',
  } as Record<EmbedColors, string>,
  radius: 16,
};

export interface IEmbedPreset {
  key: 'ranch' | 'bridle' | 'green' | 'violet' | 'mono';
  colors: Partial<Record<EmbedColors, string>>;
  radius: number;
}

/** Starting points for the look. A preset touches the look and nothing else. */
export const EMBED_PRESETS: readonly IEmbedPreset[] = [
  { key: 'ranch', colors: EMBED_RANCH_LOOK.colors, radius: EMBED_RANCH_LOOK.radius },
  { key: 'bridle', colors: BRIDLE_DARK, radius: 14 },
  { key: 'green', colors: { '--bridle-primary': '#2da44e', '--bridle-primary-fg': '#ffffff' }, radius: 6 },
  { key: 'violet', colors: { '--bridle-primary': '#635bff', '--bridle-primary-fg': '#ffffff' }, radius: 10 },
  { key: 'mono', colors: { '--bridle-primary': '#ffffff', '--bridle-primary-fg': '#000000' }, radius: 8 },
];

export const EMBED_FONTS: Record<EmbedFonts, string> = {
  system: 'ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif',
  geist: "'Geist', sans-serif",
  inter: "'Inter', sans-serif",
  serif: 'Georgia, serif',
};

/** The bubble's glyphs, as the inside of a 24 x 24 stroked SVG. */
export const EMBED_ICONS: Record<EmbedIcons, string> = {
  builtin: '<path d="M5 5h14v10H10l-5 4z"/>',
  spark:
    '<path d="M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5 18 18M6 18l2.5-2.5M15.5 8.5 18 6"/>',
  layers: '<path d="M12 2 2 7l10 5 10-5-10-5z"/><path d="M2 17l10 5 10-5"/><path d="M2 12l10 5 10-5"/>',
  help: '<circle cx="12" cy="12" r="9"/><path d="M9.5 9a2.5 2.5 0 015 .5c0 1.7-2.5 2-2.5 3.5M12 17h.01"/>',
};

/** A copy that shares nothing with the original. */
export function cloneEmbedConfig(config: IEmbedConfig): IEmbedConfig {
  return { ...config, colors: { ...config.colors }, suggestions: [...config.suggestions] };
}

/**
 * Where the panel starts: the widget's defaults in bubble mode, dressed as
 * the landing's chat. The greeting and the questions are the page's copy and
 * arrive already in the visitor's language.
 */
export function ranchEmbedConfig(copy: {
  title: string;
  placeholder: string;
  greeting: string;
  suggestions: string[];
}): IEmbedConfig {
  return {
    ...cloneEmbedConfig(EMBED_DEFAULTS),
    mode: 'inline',
    colors: { ...EMBED_RANCH_LOOK.colors },
    radius: EMBED_RANCH_LOOK.radius,
    greetingDelay: 0,
    title: copy.title,
    placeholder: copy.placeholder,
    greeting: copy.greeting,
    suggestions: [...copy.suggestions],
  };
}

// ── What differs from the defaults ─────────────────────────────

/** The fields that describe the widget, as opposed to where it is installed. */
export const EMBED_LOOK_KEYS = ['colors', 'radius', 'font', 'fabIcon', 'corner', 'offset'] as const;
export const EMBED_CONTENT_KEYS = [
  'title',
  'placeholder',
  'greeting',
  'greetingDelay',
  'emptyAvatar',
  'emptyTitle',
  'emptySubtitle',
  'suggestions',
] as const;
export const EMBED_CONTEXT_KEYS = ['prompt'] as const;
export const EMBED_ADVANCED_KEYS = ['customCss', 'stylesheet', 'mount'] as const;

type EmbedOptionKeys =
  | (typeof EMBED_LOOK_KEYS)[number]
  | (typeof EMBED_CONTENT_KEYS)[number]
  | (typeof EMBED_CONTEXT_KEYS)[number]
  | (typeof EMBED_ADVANCED_KEYS)[number]
  | 'mode';

function changedColors(config: IEmbedConfig): EmbedColors[] {
  return EMBED_COLORS.filter((key) => config.colors[key].toLowerCase() !== BRIDLE_DARK[key]);
}

/** Whether a field has a value the snippet has to say. */
export function isEmbedChanged(config: IEmbedConfig, key: EmbedOptionKeys): boolean {
  switch (key) {
    case 'colors':
      return changedColors(config).length > 0;
    case 'suggestions':
      return config.suggestions.length > 0;
    case 'mount':
      return config.mode === 'inline' && config.mount !== EMBED_DEFAULTS.mount;
    case 'corner':
    case 'offset':
    case 'fabIcon':
      return config.mode === 'floating' && config[key] !== EMBED_DEFAULTS[key];
    default:
      return config[key] !== EMBED_DEFAULTS[key];
  }
}

/** How many things the visitor has set: colours one by one, the rest by field. */
export function embedChangeCount(config: IEmbedConfig): number {
  const fields: EmbedOptionKeys[] = [
    'mode',
    ...EMBED_LOOK_KEYS.filter((key) => key !== 'colors'),
    ...EMBED_CONTENT_KEYS,
    ...EMBED_CONTEXT_KEYS,
    ...EMBED_ADVANCED_KEYS,
  ];
  return changedColors(config).length + fields.filter((key) => isEmbedChanged(config, key)).length;
}

// ── Contrast ───────────────────────────────────────────────────

function luminance(hex: string): number {
  const value = hex.replace('#', '');
  const parts = [0, 2, 4].map((at) => parseInt(value.slice(at, at + 2), 16) / 255);
  const linear = parts.map((v) => (v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4)));
  return 0.2126 * (linear[0] ?? 0) + 0.7152 * (linear[1] ?? 0) + 0.0722 * (linear[2] ?? 0);
}

/** WCAG contrast ratio of two `#rrggbb` colours: 1 (none) to 21. */
export function embedContrast(a: string, b: string): number {
  const la = luminance(a);
  const lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

// ── The code ───────────────────────────────────────────────────

export type EmbedLineKinds = 'tag' | 'attr' | 'css' | 'js' | 'comment' | 'blank';

export interface IEmbedLine {
  text: string;
  kind: EmbedLineKinds;
  /** Says something the defaults would not: marked in the panel. */
  changed?: boolean;
}

function line(text: string, kind: EmbedLineKinds): IEmbedLine {
  return { text, kind };
}

/** The address of the SDK for the chosen source and version. */
export function embedSdkUrl(config: Pick<IEmbedConfig, 'source' | 'version'>): string {
  if (config.source === 'jsdelivr') {
    const tag =
      config.version === 'pinned' ? EMBED_PINNED_VERSION : config.version === 'major' ? '0' : 'latest';
    return `https://cdn.jsdelivr.net/npm/@cleanslice/bridle@${tag}`;
  }
  // The Bridle CDN keeps two files: the newest build and the newest 0.x.
  return `https://bridle.cleanslice.org/sdk/${config.version === 'latest' ? 'latest' : 'v0'}.js`;
}

/** The versions a source can serve; an exact one is on jsDelivr only. */
export function embedVersionsFor(source: EmbedSources): EmbedVersions[] {
  return source === 'jsdelivr' ? ['latest', 'major', 'pinned'] : ['latest', 'major'];
}

function attribute(value: string): string {
  return value.split('&').join('&amp;').split('"').join('&quot;');
}

/** The bubble's glyph as an image address, drawn in the colour of its text. */
export function embedIconUri(config: IEmbedConfig): string {
  const stroke = config.colors['--bridle-primary-fg'].replace('#', '%23');
  const shape = EMBED_ICONS[config.fabIcon].split('"').join("'");
  return (
    "data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' " +
    `fill='none' stroke='${stroke}' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'>${shape}</svg>`
  );
}

/** The declarations for `bridle-chat`: variables first, then its place. */
export function embedCss(config: IEmbedConfig): string[] {
  const out: string[] = [];
  const changed = changedColors(config);
  const scheme = changed.some((key) => EMBED_SCHEME_COLORS.includes(key));
  for (const key of EMBED_COLORS) {
    const whole = scheme && EMBED_SCHEME_COLORS.includes(key);
    if (changed.includes(key) || whole) out.push(`${key}: ${config.colors[key]};`);
  }
  if (isEmbedChanged(config, 'radius')) out.push(`--bridle-radius: ${config.radius}px;`);
  if (isEmbedChanged(config, 'font')) out.push(`--bridle-font: ${EMBED_FONTS[config.font]};`);
  if (config.mode === 'floating') {
    const moved = isEmbedChanged(config, 'offset');
    if (config.corner === 'left') out.push('right: auto;', `left: ${config.offset}px;`);
    else if (moved) out.push(`right: ${config.offset}px;`);
    if (moved) out.push(`bottom: ${config.offset}px;`);
  }
  return out;
}

/** One line of CSS: the widget tolerates it in an attribute only that way. */
function oneLine(css: string): string {
  return css
    .split('\n')
    .map((part) => part.trim())
    .filter(Boolean)
    .join(' ');
}

interface IEmbedOption {
  attr: string;
  /** The `init()` option; null where the SDK has none. */
  option: string | null;
  value: (config: IEmbedConfig) => string | number | string[] | null;
}

const OPTIONS: readonly IEmbedOption[] = [
  { attr: 'data-mode', option: 'mode', value: (c) => (isEmbedChanged(c, 'mode') ? c.mode : null) },
  { attr: 'data-mount', option: 'mount', value: (c) => (c.mode === 'inline' ? c.mount : null) },
  { attr: 'data-title', option: 'title', value: (c) => (isEmbedChanged(c, 'title') ? c.title : null) },
  {
    attr: 'data-placeholder',
    option: null,
    value: (c) => (isEmbedChanged(c, 'placeholder') ? c.placeholder : null),
  },
  { attr: 'data-greeting', option: 'greeting', value: (c) => c.greeting || null },
  {
    attr: 'data-greeting-delay',
    option: 'greetingDelay',
    value: (c) => (c.greeting && isEmbedChanged(c, 'greetingDelay') ? c.greetingDelay : null),
  },
  { attr: 'data-empty-avatar', option: 'emptyAvatar', value: (c) => c.emptyAvatar || null },
  { attr: 'data-empty-title', option: 'emptyTitle', value: (c) => c.emptyTitle || null },
  { attr: 'data-empty-subtitle', option: 'emptySubtitle', value: (c) => c.emptySubtitle || null },
  {
    attr: 'data-suggestions',
    option: 'suggestions',
    value: (c) => (c.suggestions.length ? c.suggestions : null),
  },
  { attr: 'data-prompt', option: 'prompt', value: (c) => c.prompt.trim() || null },
  {
    attr: 'data-fab-icon',
    option: 'fabIcon',
    value: (c) => (isEmbedChanged(c, 'fabIcon') ? embedIconUri(c) : null),
  },
  { attr: 'data-custom-css', option: 'customCss', value: (c) => c.customCss.trim() || null },
  {
    attr: 'data-stylesheet',
    option: 'stylesheets',
    value: (c) => {
      const urls = c.stylesheet
        .split(',')
        .map((url) => url.trim())
        .filter(Boolean);
      return urls.length ? urls : null;
    },
  },
];

/** The id of the element an inline chat is mounted in, when the mount is one. */
function mountId(mount: string): string | null {
  return /^#[A-Za-z][\w-]*$/.test(mount) ? mount.slice(1) : null;
}

/** The script tag: paste it before `</body>`. */
export function embedScript(config: IEmbedConfig): IEmbedLine[] {
  const out: IEmbedLine[] = [];
  if (config.mode === 'inline') {
    const id = mountId(config.mount);
    if (id) out.push(line(`<div id="${id}" style="height: 560px; max-width: 820px;"></div>`, 'tag'));
  }
  const css = embedCss(config);
  if (css.length) {
    out.push(line('<style>', 'tag'), line('  bridle-chat {', 'tag'));
    for (const rule of css) out.push(line(`    ${rule}`, 'css'));
    out.push(line('  }', 'tag'), line('</style>', 'tag'));
  }
  out.push(line('<script', 'tag'));
  out.push(line(`  src="${embedSdkUrl(config)}"`, 'attr'));
  out.push(line(`  data-api-url="${attribute(config.apiUrl)}"`, 'attr'));
  out.push(line(`  data-agent-id="${attribute(config.agentId)}"`, 'attr'));
  if (config.access === 'private') out.push(line('  data-token="<JWT minted by your backend>"', 'attr'));
  for (const option of OPTIONS) {
    const value = option.value(config);
    if (value === null) continue;
    const text = Array.isArray(value)
      ? value.join(option.attr === 'data-suggestions' ? '|' : ', ')
      : option.attr === 'data-custom-css'
        ? oneLine(String(value))
        : String(value);
    out.push(line(`  ${option.attr}="${attribute(text)}"`, 'attr'));
  }
  out.push(line('></script>', 'tag'));
  return out;
}

function quote(value: string): string {
  return `'${value.split('\\').join('\\\\').split("'").join("\\'").split('\n').join('\\n')}'`;
}

function template(value: string): string {
  return '`' + value.split('\\').join('\\\\').split('`').join('\\`').split('${').join('\\${') + '`';
}

/** The same widget started from code, for a site that builds its own pages. */
export function embedInit(config: IEmbedConfig): IEmbedLine[] {
  const out: IEmbedLine[] = [
    line(`<script src="${embedSdkUrl(config)}"></script>`, 'tag'),
    line('<script>', 'tag'),
    line('  const chat = window.Bridle.init({', 'js'),
    line(`    apiUrl: ${quote(config.apiUrl)},`, 'js'),
    line(`    agentId: ${quote(config.agentId)},`, 'js'),
  ];
  if (config.access === 'private') {
    out.push(line('    token: () => getEmbedToken(), // your backend: POST /auth/embed/token', 'js'));
  }
  for (const option of OPTIONS) {
    if (!option.option) continue;
    const value = option.value(config);
    if (value === null) continue;
    const text = Array.isArray(value)
      ? `[${value.map(quote).join(', ')}]`
      : typeof value === 'number'
        ? String(value)
        : option.option === 'customCss'
          ? template(value)
          : quote(value);
    out.push(line(`    ${option.option}: ${text},`, 'js'));
  }
  const variables = embedCss(config).filter((rule) => rule.startsWith('--'));
  if (variables.length) {
    out.push(line('    theme: {', 'js'));
    for (const rule of variables) {
      const at = rule.indexOf(': ');
      out.push(line(`      ${quote(rule.slice(0, at))}: ${quote(rule.slice(at + 2, -1))},`, 'js'));
    }
    out.push(line('    },', 'js'));
  }
  out.push(line('  });', 'js'), line('</script>', 'tag'));
  return out;
}

/** The variables alone, for a site that keeps them in its own stylesheet. */
export function embedStyles(config: IEmbedConfig, emptyNote: string): IEmbedLine[] {
  const css = embedCss(config);
  const out: IEmbedLine[] = [line('bridle-chat {', 'tag')];
  if (!css.length) out.push(line(`  /* ${emptyNote} */`, 'comment'));
  for (const rule of css) out.push(line(`  ${rule}`, 'css'));
  out.push(line('}', 'tag'));
  return out;
}

/**
 * What the backend of a private agent's site runs. The two comments are the
 * panel's copy and come in already translated.
 */
export function embedToken(config: IEmbedConfig, notes: { before: string; after: string }): IEmbedLine[] {
  return [
    line(`# ${notes.before}`, 'comment'),
    line(`curl -X POST "${config.apiUrl.replace(/\/+$/, '')}/auth/embed/token" \\`, 'js'),
    line('  -H "Authorization: Bearer $RANCH_API_KEY" \\', 'js'),
    line('  -H "Content-Type: application/json" \\', 'js'),
    line(`  -d '{"sub":"user-123","email":"alice@example.com","expiresIn":"7d"}'`, 'js'),
    line('', 'blank'),
    line(`# ${notes.after}`, 'comment'),
  ];
}

/**
 * Marks the lines that would not be there, or would read differently, for a
 * widget left at its defaults with the same installation (API, agent, access,
 * source, version). Structure and comments are never marked.
 */
export function markEmbedChanges(lines: IEmbedLine[], baseline: IEmbedLine[]): IEmbedLine[] {
  const known = new Set(baseline.map((entry) => entry.text));
  return lines.map((entry) => ({
    ...entry,
    changed: (entry.kind === 'attr' || entry.kind === 'css' || entry.kind === 'js') && !known.has(entry.text),
  }));
}

/** The defaults with this configuration's installation. */
export function embedBaseline(config: IEmbedConfig): IEmbedConfig {
  return {
    ...cloneEmbedConfig(EMBED_DEFAULTS),
    apiUrl: config.apiUrl,
    agentId: config.agentId,
    access: config.access,
    source: config.source,
    version: config.version,
  };
}

// ── Colouring a line ───────────────────────────────────────────

export type EmbedTones = 'tag' | 'name' | 'value' | 'comment' | 'plain';
export interface IEmbedSpan {
  text: string;
  tone: EmbedTones;
}

/** A line cut into coloured spans. The text is the line's, unchanged. */
export function embedSpans(entry: IEmbedLine): IEmbedSpan[] {
  const { text, kind } = entry;
  if (kind === 'tag') return [{ text, tone: 'tag' }];
  if (kind === 'comment') return [{ text, tone: 'comment' }];
  if (kind === 'attr') {
    const at = text.indexOf('=');
    if (at < 0) return [{ text, tone: 'plain' }];
    return [
      { text: text.slice(0, at), tone: 'name' },
      { text: '=', tone: 'plain' },
      { text: text.slice(at + 1), tone: 'value' },
    ];
  }
  if (kind === 'css' || kind === 'js') {
    const at = text.indexOf(': ');
    if (at < 0) return [{ text, tone: 'plain' }];
    const note = kind === 'js' ? text.indexOf(' // ', at) : -1;
    const spans: IEmbedSpan[] = [
      { text: text.slice(0, at), tone: 'name' },
      { text: ':', tone: 'plain' },
      { text: note < 0 ? text.slice(at + 1) : text.slice(at + 1, note), tone: 'value' },
    ];
    if (note >= 0) spans.push({ text: text.slice(note), tone: 'comment' });
    return spans;
  }
  return [{ text, tone: 'plain' }];
}
