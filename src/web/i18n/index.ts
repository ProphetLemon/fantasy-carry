import { en } from './en.ts';
import type { MessageKey } from './en.ts';
import { es } from './es.ts';

export const LANGUAGES = ['en', 'es'] as const;
export type Language = (typeof LANGUAGES)[number];
export const DEFAULT_LANGUAGE: Language = 'en';

/** Display names are written in their own language and never translated. */
export const LANGUAGE_NAMES: Record<Language, string> = { en: 'English', es: 'Español' };

const catalogs: Record<Language, Record<MessageKey, string>> = { en, es };

export type Translate = (key: MessageKey) => string;

export type { MessageKey };

function asLanguage(value: string): Language | undefined {
  const base = value.trim().toLowerCase().split('-')[0];
  return LANGUAGES.find((language) => language === base);
}

/**
 * Picks the page language: an explicit `?lang=` value first, then the
 * `Accept-Language` header (by q-value), then English.
 */
export function negotiateLanguage(
  queryLang: string | string[] | undefined,
  acceptLanguage: string | undefined,
): Language {
  const explicit = Array.isArray(queryLang) ? queryLang.at(-1) : queryLang;
  if (explicit) {
    const language = asLanguage(explicit);
    if (language) return language;
  }
  if (acceptLanguage) {
    const ranked = acceptLanguage
      .split(',')
      .map((part, index) => {
        const [tag = '', ...params] = part.trim().split(';');
        const q = params.map((p) => p.trim()).find((p) => p.startsWith('q='));
        const weight = q ? Number(q.slice(2)) : 1;
        return { tag, weight: Number.isNaN(weight) ? 0 : weight, index };
      })
      .filter((entry) => entry.weight > 0)
      .sort((a, b) => b.weight - a.weight || a.index - b.index);
    for (const entry of ranked) {
      const language = asLanguage(entry.tag);
      if (language) return language;
    }
  }
  return DEFAULT_LANGUAGE;
}

export function translator(language: Language): Translate {
  const catalog = catalogs[language];
  return (key) => catalog[key];
}
