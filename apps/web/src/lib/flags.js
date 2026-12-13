/**
 * Country flags. Deliberately not emoji: Windows ships no flag emoji font, so a
 * regional-indicator pair degrades to two letters there. flag-icons ships the SVGs
 * and the CSS that maps `fi fi-cn` to them.
 */
const ALIASES = {
  uk: 'gb',
  en: 'gb',
  el: 'gr',
  zh: 'cn',
  ja: 'jp',
  ko: 'kr',
};

/** Lower-case ISO 3166-1 alpha-2 code, or '' when the value is not one. */
export function normalizeFlagCode(code) {
  const raw = String(code ?? '').trim().toLowerCase();
  if (!raw) return '';
  const alias = ALIASES[raw];
  if (alias) return alias;
  return /^[a-z]{2}$/.test(raw) ? raw : '';
}
