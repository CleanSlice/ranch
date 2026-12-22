/** What the install's run-time settings say about analytics (data-model.md). */
export interface AnalyticsSettings {
  enabled: boolean;
  host: string;
  key: string;
}

/** The two `runtimeConfig.public` values this slice reads. */
export interface AnalyticsPublicConfig {
  analyticsHost?: unknown;
  analyticsKey?: unknown;
}

const OFF: AnalyticsSettings = { enabled: false, host: '', key: '' };

const text = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');

// Plain http only reaches a collector on this machine (the e2e harness and a
// developer's own test project); anything public goes over https.
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1']);

function readHost(value: unknown): string {
  const raw = text(value).replace(/\/+$/, '');
  if (!raw || /\s/.test(raw)) return '';
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return '';
  }
  if (!url.hostname) return '';
  if (url.protocol === 'https:') return raw;
  if (url.protocol === 'http:' && LOCAL_HOSTS.has(url.hostname)) return raw;
  return '';
}

// The ingest key is the only kind allowed: it can write events and read
// nothing. A personal key (another prefix) in this setting would be shipped to
// every browser, so it is refused rather than used.
function readKey(value: unknown): string {
  const key = text(value);
  return /^phc_[A-Za-z0-9_-]+$/.test(key) ? key : '';
}

/**
 * Whether this install sends analytics, and where. Pure: the caller passes
 * `useRuntimeConfig().public`. Either value missing or malformed means off
 * (FR-001), and neither is ever logged.
 */
export function readAnalyticsSettings(pub: AnalyticsPublicConfig): AnalyticsSettings {
  const host = readHost(pub.analyticsHost);
  const key = readKey(pub.analyticsKey);
  return host && key ? { enabled: true, host, key } : OFF;
}
