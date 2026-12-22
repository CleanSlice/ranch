import { LANGUAGE_CODES, SOURCE_LOCALE, type LanguageCode } from '../../setup/i18n/locales';

/** The languages that live under a prefix (`/ru/...`); the source one has none. */
const PREFIXED = LANGUAGE_CODES.filter((code) => code !== SOURCE_LOCALE);

/** The language an address is in, read from its first segment. */
export function localeOfPath(path: string): LanguageCode {
  const first = path.split('/')[1] ?? '';
  return (PREFIXED as readonly string[]).includes(first) ? (first as LanguageCode) : SOURCE_LOCALE;
}

/** `/ru/agents` → `/agents`, `/ru` → `/`; an address without a prefix is unchanged. */
export function stripLocalePrefix(path: string): string {
  const code = localeOfPath(path);
  if (code === SOURCE_LOCALE) return path;
  const rest = path.slice(code.length + 1);
  return rest === '' ? '/' : rest;
}
