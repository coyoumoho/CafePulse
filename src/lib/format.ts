// Formatting helpers shared across dashboard + admin components.
// All functions accept the active CafePulse language ("ar" | "en" | "fr") and
// localize through the matching ICU locale (ar-MA keeps Western digits).

import { LOCALES, type Lang } from "@/lib/i18n/translations";

function localeOf(lang: Lang): string {
  return LOCALES[lang] ?? "en-US";
}

/** Currency formatting via Intl — e.g. "‏1.234,50 US$" (ar), "$1,234.50" (en), "1 234,50 $US" (fr). */
export function formatMoney(
  value: number,
  currency = "USD",
  lang: Lang = "en",
  opts?: { compact?: boolean }
): string {
  const locale = localeOf(lang);
  if (opts?.compact && Math.abs(value) >= 1000) {
    return new Intl.NumberFormat(locale, {
      style: "currency",
      currency,
      notation: "compact",
      compactDisplay: "short",
      maximumFractionDigits: 1,
    }).format(value);
  }
  return new Intl.NumberFormat(locale, { style: "currency", currency }).format(value);
}

export function formatNumber(value: number, lang: Lang = "en"): string {
  return new Intl.NumberFormat(localeOf(lang)).format(value);
}

/** Localized relative time — "قبل 5 دقائق" (ar), "5m ago" (en), "il y a 5 min" (fr). */
export function formatRelative(iso: string, lang: Lang = "en"): string {
  const locale = localeOf(lang);
  // narrow gives "5m ago" in English; French needs "short" for "il y a 5 min".
  const rtf = new Intl.RelativeTimeFormat(locale, {
    numeric: "auto",
    style: locale === "fr-FR" ? "short" : "narrow",
  });
  const diff = Date.now() - new Date(iso).getTime();
  const minutes = Math.floor(diff / 60000);
  if (minutes < 1) return rtf.format(0, "second");
  if (minutes < 60) return rtf.format(-minutes, "minute");
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return rtf.format(-hours, "hour");
  const days = Math.floor(hours / 24);
  if (days < 7) return rtf.format(-days, "day");
  if (days < 30) {
    const weeks = Math.floor(days / 7);
    return rtf.format(-weeks, "week");
  }
  const months = Math.floor(days / 30);
  if (months < 12) return rtf.format(-months, "month");
  return rtf.format(-Math.floor(months / 12), "year");
}

export function formatDate(iso: string, lang: Lang = "en"): string {
  return new Date(iso).toLocaleDateString(localeOf(lang), {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

export function formatTime(iso: string, lang: Lang = "en"): string {
  return new Date(iso).toLocaleTimeString(localeOf(lang), {
    hour: "numeric",
    minute: "2-digit",
  });
}

export function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() ?? "")
    .join("");
}
