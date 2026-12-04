/** Presentation helpers for the alpha pages: time zones, remaining time, points and the final-points rule. */
import { isWeekFinal, WEEK_FINAL_AFTER_MS } from '../../game/weeks/index.ts';
import type { Language } from '../i18n/index.ts';

/** First-party preference cookies (NFR-PRIV-5): the chosen language and the browser's time zone. */
export const LANGUAGE_COOKIE = 'fc_lang';
export const TIMEZONE_COOKIE = 'fc_tz';
export const PREFERENCE_MAX_AGE_SECONDS = 365 * 24 * 60 * 60;

/**
 * Points of a week are shown as final once its last match is more than this long ago (game-design §7).
 * Single source: the game domain's {@link WEEK_FINAL_AFTER_MS}, also used by item settlement and weekly packs.
 */
export const FINAL_AFTER_MS = WEEK_FINAL_AFTER_MS;

/** True when the week's last match is more than {@link FINAL_AFTER_MS} old at `now`. */
export function isFinal(lastMatchAt: Date | null, now: Date): boolean {
  return isWeekFinal({ lastMatchAt }, now);
}

export const DEFAULT_TIME_ZONE = 'UTC';

/** The time zone named by a cookie value, or UTC when it is missing or not a zone this runtime knows. */
export function resolveTimeZone(value: string | undefined): string {
  if (!value || value.length > 64 || !/^[A-Za-z0-9_+\-/]+$/.test(value)) return DEFAULT_TIME_ZONE;
  try {
    new Intl.DateTimeFormat('en', { timeZone: value });
    return value;
  } catch {
    return DEFAULT_TIME_ZONE;
  }
}

/** `en-GB` and `es-ES` name zones by abbreviation ("CET"); `en-US` would say "GMT+1". */
const LOCALES: Record<Language, string> = { en: 'en-GB', es: 'es-ES' };

/** "Sun 24 Jan, 17:00 CET": weekday, day, month, 24-hour time and the zone, in the user's zone (NFR-I18N-3). */
export function formatInstant(date: Date, language: Language, timeZone: string): string {
  return new Intl.DateTimeFormat(LOCALES[language], {
    timeZone,
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    timeZoneName: 'short',
  }).format(date);
}

function calendarDate(value: string | null): Date | null {
  if (value === null || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isNaN(date.getTime()) ? null : date;
}

/**
 * The two ends of a calendar range ("15 Jan" and "21 Feb 2027"); the first carries its year only when the years
 * differ. Null unless both are valid "YYYY-MM-DD" dates. These are days, not instants: no time zone applies.
 */
export function formatDateRange(
  start: string | null,
  end: string | null,
  language: Language,
): { start: string; end: string } | null {
  const from = calendarDate(start);
  const to = calendarDate(end);
  if (from === null || to === null) return null;
  const sameYear = from.getUTCFullYear() === to.getUTCFullYear();
  const format = (date: Date, withYear: boolean) =>
    new Intl.DateTimeFormat(LOCALES[language], {
      timeZone: 'UTC',
      day: 'numeric',
      month: 'short',
      ...(withYear ? { year: 'numeric' as const } : {}),
    }).format(date);
  return { start: format(from, !sameYear), end: format(to, true) };
}

/** "1d 18h", "3h 20m" or "12m"; the units are the same in every language. */
export function formatRemaining(ms: number): string {
  const minutes = Math.max(0, Math.floor(ms / 60_000));
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor((minutes % 1440) / 60);
  const rest = minutes % 60;
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${rest}m`;
  return `${rest}m`;
}

/** Points with one decimal in the page language ("12.5" / "12,5"). */
export function formatPoints(points: number, language: Language): string {
  return new Intl.NumberFormat(LOCALES[language], { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(points);
}

/** `{name}`-style placeholders in catalog messages. */
export function fill(text: string, values: Record<string, string>): string {
  return text.replace(/\{(\w+)\}/g, (match, name: string) => values[name] ?? match);
}

/** A source-code link is only ever rendered for an http(s) URL. */
export function safeUrl(value: string | undefined): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : null;
  } catch {
    return null;
  }
}

/** Repository of the project (AGPL: users of the network service are offered its source, NFR-LEGAL-5). */
export const DEFAULT_SOURCE_URL = 'https://github.com/ProphetLemon/fantasy-carry';
