"use client";

// CafePulse i18n engine — Arabic default (SSR paints `lang="ar" dir="rtl"`),
// English + French fully supported. The chosen language is persisted in
// localStorage under "cp_lang" and applied after hydration; switching flips
// `<html lang>` and `dir` instantly.
//
// The language is modelled as an external store (localStorage + in-memory
// listeners) consumed through useSyncExternalStore — the server snapshot is
// always the Arabic default, so SSR and the hydration render match exactly.

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import {
  DEFAULT_LANG,
  LANGS,
  LOCALES,
  dictionaries,
  type Lang,
} from "./translations";

export { LANGS, DEFAULT_LANG, LOCALES };
export type { Lang };

const STORAGE_KEY = "cp_lang";

export type TextDirection = "rtl" | "ltr";

export interface I18nContextValue {
  /** Active language code. */
  lang: Lang;
  /** Switch language (persists to localStorage + syncs <html lang/dir>). */
  setLang: (lang: Lang) => void;
  /** Translate a dot-namespaced key. Fallback chain: current lang → en → key. */
  t: (key: string, vars?: Record<string, string | number>) => string;
  /** "rtl" | "ltr" for the active language. */
  dir: TextDirection;
  /** True when the active language is right-to-left. */
  isRTL: boolean;
  /** Full ICU locale: "ar-MA" | "en-US" | "fr-FR". */
  locale: string;
  /** Pick the localized field: ar → obj.nameAr ?? obj.name, fr → obj.nameFr ?? obj.name, en → obj.name. */
  pick: (obj: object | null | undefined, base: string) => string;
}

const I18nContext = createContext<I18nContextValue | null>(null);

export function dirOf(lang: Lang): TextDirection {
  return lang === "ar" ? "rtl" : "ltr";
}

function isLang(value: unknown): value is Lang {
  return typeof value === "string" && (LANGS as readonly string[]).includes(value);
}

// ── External language store (localStorage + subscribers) ────────────────────

const listeners = new Set<() => void>();

function subscribe(callback: () => void): () => void {
  listeners.add(callback);
  // Sync across tabs.
  window.addEventListener("storage", callback);
  return () => {
    listeners.delete(callback);
    window.removeEventListener("storage", callback);
  };
}

/** Client snapshot: the stored preference (validated), defaulting to Arabic. */
function getLangSnapshot(): Lang {
  try {
    const stored = window.localStorage.getItem(STORAGE_KEY);
    if (isLang(stored)) return stored;
  } catch {
    // Storage may be unavailable (private mode) — fall through to the default.
  }
  return DEFAULT_LANG;
}

/** Server / hydration snapshot: always the Arabic default. */
function getServerLangSnapshot(): Lang {
  return DEFAULT_LANG;
}

// ── Translation ─────────────────────────────────────────────────────────────

function translate(
  lang: Lang,
  key: string,
  vars?: Record<string, string | number>
): string {
  let str = dictionaries[lang][key] ?? dictionaries.en[key] ?? key;
  if (vars) {
    for (const [name, value] of Object.entries(vars)) {
      str = str.split(`{${name}}`).join(String(value));
    }
  }
  return str;
}

// ── Provider ────────────────────────────────────────────────────────────────

export function I18nProvider({ children }: { children: ReactNode }) {
  const lang = useSyncExternalStore(
    subscribe,
    getLangSnapshot,
    getServerLangSnapshot
  );
  const dir = dirOf(lang);

  // Keep <html lang> + dir in sync with the active language (external system).
  useEffect(() => {
    document.documentElement.lang = lang;
    document.documentElement.dir = dirOf(lang);
  }, [lang]);

  const setLang = useCallback((next: Lang) => {
    try {
      window.localStorage.setItem(STORAGE_KEY, next);
    } catch {
      // Storage may be unavailable (private mode) — ignore.
    }
    document.documentElement.lang = next;
    document.documentElement.dir = dirOf(next);
    for (const listener of listeners) listener();
  }, []);

  const t = useCallback(
    (key: string, vars?: Record<string, string | number>) =>
      translate(lang, key, vars),
    [lang]
  );

  const pick = useCallback(
    (obj: object | null | undefined, base: string): string => {
      if (!obj) return "";
      const record = obj as Record<string, unknown>;
      const suffix = lang === "ar" ? "Ar" : lang === "fr" ? "Fr" : null;
      if (suffix) {
        const localized = record[`${base}${suffix}`];
        if (typeof localized === "string" && localized.trim()) return localized;
      }
      const fallback = record[base];
      return typeof fallback === "string" ? fallback : "";
    },
    [lang]
  );

  const value = useMemo<I18nContextValue>(
    () => ({
      lang,
      setLang,
      t,
      dir,
      isRTL: dir === "rtl",
      locale: LOCALES[lang],
      pick,
    }),
    [lang, setLang, t, dir, pick]
  );

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nContextValue {
  const ctx = useContext(I18nContext);
  if (!ctx) {
    throw new Error("useI18n must be used within an <I18nProvider>");
  }
  return ctx;
}
