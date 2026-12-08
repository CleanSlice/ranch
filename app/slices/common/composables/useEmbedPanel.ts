import {
  EMBED_DEFAULTS,
  cloneEmbedConfig,
  ranchEmbedConfig,
  type EmbedOutputs,
  type IEmbedConfig,
} from '#common/utils/embedSnippet';

export type EmbedTabs = 'setup' | 'look' | 'content' | 'context' | 'advanced';

/** The page's own copy the panel starts from, already in the visitor's language. */
export interface IEmbedCopy {
  title: string;
  placeholder: string;
  greeting: string;
  suggestions: string[];
}

/**
 * The state of the landing's "Put it on your site" panel (RANCH-48): whether
 * it is open, what the visitor has set, which tab and which output they look
 * at. One state for the page: the button under the demo, the panel, the code
 * and the preview all read it.
 *
 * Nothing is kept past the page: it is a configurator, not an account.
 */
export function useEmbedPanel() {
  const open = useState('land-embed-open', () => false);
  const config = useState<IEmbedConfig>('land-embed-config', () => cloneEmbedConfig(EMBED_DEFAULTS));
  const started = useState('land-embed-started', () => false);
  const tab = useState<EmbedTabs>('land-embed-tab', () => 'setup');
  const output = useState<EmbedOutputs>('land-embed-output', () => 'script');
  /** Bumped to make the preview play the greeting again. */
  const replay = useState('land-embed-replay', () => 0);

  /** Opens the panel; the first time, dressed as the landing's chat. */
  function show(copy: IEmbedCopy) {
    if (!started.value) {
      config.value = ranchEmbedConfig(copy);
      started.value = true;
    }
    open.value = true;
  }

  function hide() {
    open.value = false;
  }

  /** Back to the landing's look. The installation the visitor typed stays. */
  function reset(copy: IEmbedCopy) {
    const kept = config.value;
    config.value = {
      ...ranchEmbedConfig(copy),
      apiUrl: kept.apiUrl,
      agentId: kept.agentId,
      access: kept.access,
      source: kept.source,
      version: kept.version,
    };
  }

  return { open, config, tab, output, replay, show, hide, reset };
}
