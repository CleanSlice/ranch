import { describe, expect, test } from 'bun:test';
import {
  EMBED_DEFAULTS,
  EMBED_PINNED_VERSION,
  cloneEmbedConfig,
  embedBaseline,
  embedChangeCount,
  embedContrast,
  embedCss,
  embedInit,
  embedScript,
  embedSdkUrl,
  embedSpans,
  embedStyles,
  embedToken,
  embedVersionsFor,
  markEmbedChanges,
  ranchEmbedConfig,
  type IEmbedConfig,
} from './embedSnippet';

const texts = (lines: { text: string }[]) => lines.map((l) => l.text);
const has = (list: string[], item: string) => list.includes(item);
const plain = (patch: Partial<IEmbedConfig> = {}): IEmbedConfig => ({
  ...cloneEmbedConfig(EMBED_DEFAULTS),
  agentId: 'agent-1',
  ...patch,
});
const ranch = () =>
  ranchEmbedConfig({
    title: 'Docs Helper',
    placeholder: 'Message your agent…',
    greeting: "Hello, I'm Docs Helper.",
    suggestions: ['What can you do?', 'How do I run it?'],
  });

describe('embedSdkUrl', () => {
  test('the Bridle CDN keeps the newest build and the newest 0.x', () => {
    expect(embedSdkUrl({ source: 'cdn', version: 'latest' })).toBe(
      'https://bridle.cleanslice.org/sdk/latest.js',
    );
    expect(embedSdkUrl({ source: 'cdn', version: 'major' })).toBe('https://bridle.cleanslice.org/sdk/v0.js');
  });

  test('an exact version is on jsDelivr', () => {
    expect(embedSdkUrl({ source: 'jsdelivr', version: 'pinned' })).toBe(
      `https://cdn.jsdelivr.net/npm/@cleanslice/bridle@${EMBED_PINNED_VERSION}`,
    );
    expect(embedSdkUrl({ source: 'jsdelivr', version: 'major' })).toBe(
      'https://cdn.jsdelivr.net/npm/@cleanslice/bridle@0',
    );
    expect(embedVersionsFor('cdn')).toEqual(['latest', 'major']);
    expect(embedVersionsFor('jsdelivr')).toEqual(['latest', 'major', 'pinned']);
  });
});

describe('embedScript', () => {
  test('a widget left at its defaults is four lines of installation', () => {
    expect(texts(embedScript(plain()))).toEqual([
      '<script',
      '  src="https://bridle.cleanslice.org/sdk/latest.js"',
      '  data-api-url="https://api.your-ranch.example.com"',
      '  data-agent-id="agent-1"',
      '></script>',
    ]);
  });

  test('a private agent asks for a token', () => {
    expect(has(texts(embedScript(plain({ access: 'private' }))), '  data-token="<JWT minted by your backend>"')).toBe(true);
  });

  test('inline mode writes the container and the mount', () => {
    const out = texts(embedScript(plain({ mode: 'inline' })));
    expect(out[0]).toBe('<div id="bridle-chat" style="height: 560px; max-width: 820px;"></div>');
    expect(has(out, '  data-mode="inline"')).toBe(true);
    expect(has(out, '  data-mount="#bridle-chat"')).toBe(true);
  });

  test('a mount that is not a plain id gets no container of ours', () => {
    const out = texts(embedScript(plain({ mode: 'inline', mount: '.sidebar .chat' })));
    expect(out[0]).toBe('<script');
    expect(has(out, '  data-mount=".sidebar .chat"')).toBe(true);
  });

  test('content goes in as attributes, quotes escaped, suggestions by a pipe', () => {
    const out = texts(
      embedScript(
        plain({
          title: 'Ask "Docs" & more',
          greeting: 'Hi!',
          greetingDelay: 0,
          suggestions: ['One', 'Two'],
          prompt: ' Page: /pricing ',
        }),
      ),
    );
    expect(has(out, '  data-title="Ask &quot;Docs&quot; &amp; more"')).toBe(true);
    expect(has(out, '  data-greeting="Hi!"')).toBe(true);
    expect(has(out, '  data-greeting-delay="0"')).toBe(true);
    expect(has(out, '  data-suggestions="One|Two"')).toBe(true);
    expect(has(out, '  data-prompt="Page: /pricing"')).toBe(true);
  });

  test('a delay with no greeting says nothing', () => {
    const out = texts(embedScript(plain({ greetingDelay: 500 })));
    expect(out.some((l) => l.includes('data-greeting-delay'))).toBe(false);
  });

  test('custom CSS is folded to one line', () => {
    const out = texts(embedScript(plain({ customCss: '.bridle__panel {\n  border: 0;\n}\n' })));
    expect(has(out, '  data-custom-css=".bridle__panel { border: 0; }"')).toBe(true);
  });

  test('the bubble icon and its place belong to bubble mode only', () => {
    const floating = texts(embedScript(plain({ fabIcon: 'help', corner: 'left', offset: 32 })));
    expect(floating.some((l) => l.startsWith('  data-fab-icon="data:image/svg+xml'))).toBe(true);
    expect(has(floating, '    right: auto;')).toBe(true);
    expect(has(floating, '    left: 32px;')).toBe(true);
    expect(has(floating, '    bottom: 32px;')).toBe(true);
    const inline = texts(embedScript(plain({ mode: 'inline', fabIcon: 'help', corner: 'left', offset: 32 })));
    expect(inline.some((l) => l.includes('data-fab-icon'))).toBe(false);
    expect(inline.some((l) => l.includes('left:'))).toBe(false);
  });
});

describe('embedCss', () => {
  test('nothing for the defaults', () => {
    expect(embedCss(plain())).toEqual([]);
  });

  test('a brand colour alone is one line', () => {
    const config = plain();
    config.colors['--bridle-primary'] = '#2DA44E';
    expect(embedCss(config)).toEqual(['--bridle-primary: #2DA44E;']);
  });

  test('one colour of the light and dark palette writes all five', () => {
    const config = plain();
    config.colors['--bridle-bg'] = '#130e19';
    expect(embedCss(config)).toEqual([
      '--bridle-bg: #130e19;',
      '--bridle-fg: #f1f5f9;',
      '--bridle-muted: #94a3b8;',
      '--bridle-bubble-bg: #1e293b;',
      '--bridle-border: #334155;',
    ]);
  });

  test('radius and font', () => {
    expect(embedCss(plain({ radius: 6, font: 'serif' }))).toEqual([
      '--bridle-radius: 6px;',
      '--bridle-font: Georgia, serif;',
    ]);
  });
});

describe('embedInit', () => {
  test('the same options as code, without the placeholder', () => {
    const out = texts(
      embedInit(plain({ placeholder: 'Ask…', title: "It's me", suggestions: ['One', "Two's"], radius: 6 })),
    );
    expect(out[0]).toBe('<script src="https://bridle.cleanslice.org/sdk/latest.js"></script>');
    expect(has(out, "    title: 'It\\'s me',")).toBe(true);
    expect(has(out, "    suggestions: ['One', 'Two\\'s'],")).toBe(true);
    expect(has(out, "      '--bridle-radius': '6px',")).toBe(true);
    expect(out.some((l) => l.includes('placeholder'))).toBe(false);
  });

  test('a private agent passes a function for the token', () => {
    const out = texts(embedInit(plain({ access: 'private' })));
    expect(out.some((l) => l.startsWith('    token: () => getEmbedToken(),'))).toBe(true);
  });

  test('custom CSS keeps its lines', () => {
    const out = texts(embedInit(plain({ customCss: '.a {\n  b: `c`;\n}' })));
    expect(has(out, '    customCss: `.a {\n  b: \\`c\\`;\n}`,')).toBe(true);
  });

  test('stylesheets are a list', () => {
    const out = texts(embedInit(plain({ stylesheet: '/a.css, /b.css' })));
    expect(has(out, "    stylesheets: ['/a.css', '/b.css'],")).toBe(true);
  });
});

describe('embedStyles and embedToken', () => {
  test('the defaults leave a note in place of declarations', () => {
    expect(texts(embedStyles(plain(), 'the Bridle defaults apply'))).toEqual([
      'bridle-chat {',
      '  /* the Bridle defaults apply */',
      '}',
    ]);
  });

  test('the token call goes to the Ranch API, whatever slash it ends with', () => {
    const out = texts(embedToken(plain({ apiUrl: 'https://api.example.com/' }), { before: 'a', after: 'b' }));
    expect(out[0]).toBe('# a');
    expect(out[1]).toBe('curl -X POST "https://api.example.com/auth/embed/token" \\');
    expect(out[out.length - 1]).toBe('# b');
  });
});

describe('the landing look', () => {
  test('starts in the page, with the page copy', () => {
    const config = ranch();
    expect(config.mode).toBe('inline');
    expect(config.title).toBe('Docs Helper');
    expect(config.suggestions).toEqual(['What can you do?', 'How do I run it?']);
  });

  test('counts what was set: seven colours, the radius, the mode, five fields', () => {
    // title, placeholder, greeting, its delay, suggestions
    expect(embedChangeCount(ranch())).toBe(7 + 1 + 1 + 5);
    expect(embedChangeCount(plain())).toBe(0);
  });

  test('marks what the defaults would not say', () => {
    const config = ranch();
    const marked = markEmbedChanges(embedScript(config), embedScript(embedBaseline(config)));
    const byText = (needle: string) => marked.find((l) => l.text.includes(needle));
    expect(byText('data-api-url')?.changed).toBe(false);
    expect(byText('data-agent-id')?.changed).toBe(false);
    expect(byText('data-title')?.changed).toBe(true);
    expect(byText('--bridle-primary:')?.changed).toBe(true);
    expect(byText('<script')?.changed).toBe(false);
  });

  test('a copy shares nothing', () => {
    const a = ranch();
    const b = cloneEmbedConfig(a);
    b.colors['--bridle-primary'] = '#000000';
    b.suggestions.push('x');
    expect(a.colors['--bridle-primary']).toBe('#f5a16b');
    expect(a.suggestions.length).toBe(2);
  });
});

describe('embedContrast', () => {
  test('black on white is 21, a colour on itself is 1', () => {
    expect(Math.round(embedContrast('#000000', '#ffffff'))).toBe(21);
    expect(embedContrast('#f5a16b', '#f5a16b')).toBe(1);
  });

  test('the landing look is readable', () => {
    expect(embedContrast('#f5a16b', '#1a1421') > 4.5).toBe(true);
  });
});

describe('embedSpans', () => {
  test('an attribute is a name and a value', () => {
    expect(embedSpans({ text: '  data-title="Hi"', kind: 'attr' })).toEqual([
      { text: '  data-title', tone: 'name' },
      { text: '=', tone: 'plain' },
      { text: '"Hi"', tone: 'value' },
    ]);
  });

  test('a declaration is a name and a value, a trailing note is a comment', () => {
    expect(embedSpans({ text: '    token: () => t(), // yours', kind: 'js' })).toEqual([
      { text: '    token', tone: 'name' },
      { text: ':', tone: 'plain' },
      { text: ' () => t(),', tone: 'value' },
      { text: ' // yours', tone: 'comment' },
    ]);
  });

  test('the text of a line is never changed', () => {
    for (const entry of embedScript(ranch())) {
      expect(embedSpans(entry).map((s) => s.text).join('')).toBe(entry.text);
    }
  });
});
