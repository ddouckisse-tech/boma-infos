import {
  LOCALE_STORAGE_KEY,
  THEME_STORAGE_KEY,
  isThemeChoice,
  isLocaleChoice,
  localeCookie,
  type LocaleChoice,
  type ResolvedTheme,
  type ThemeChoice,
} from "@/lib/preferences";

/**
 * Tiny external store for the reader preferences, read with
 * `useSyncExternalStore`.
 *
 * The source of truth is the DOM: the blocking inline script in <head> has
 * already applied the stored theme to <html> before React runs. Hydrating
 * from a store (rather than from an effect that calls setState) keeps the
 * server render and the hydrated render consistent, with no extra pass and
 * no flash.
 */

export type PreferencesSnapshot = {
  theme: ThemeChoice;
  resolvedTheme: ResolvedTheme;
  locale: LocaleChoice;
  /** False until the DOM has been read — i.e. during SSR and hydration. */
  ready: boolean;
};

const SERVER_SNAPSHOT: PreferencesSnapshot = {
  theme: "system",
  resolvedTheme: "light",
  locale: "fr",
  ready: false,
};

let snapshot: PreferencesSnapshot = SERVER_SNAPSHOT;
let hydrated = false;
const listeners = new Set<() => void>();

const emit = () => {
  for (const listener of listeners) listener();
};

const systemTheme = (): ResolvedTheme =>
  window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";

/** Writes the choice onto <html> and returns what is actually painted. */
const applyTheme = (choice: ThemeChoice): ResolvedTheme => {
  const root = document.documentElement;
  const resolved: ResolvedTheme = choice === "system" ? systemTheme() : choice;
  root.classList.toggle("dark", resolved === "dark");
  root.dataset.themeChoice = choice;
  root.dataset.theme = resolved;
  root.style.colorScheme = resolved;
  updateBrowserChrome(resolved);
  return resolved;
};

function updateBrowserChrome(theme: ResolvedTheme) {
  // Les deux requêtes média continuent à fonctionner en l’absence de script.
  document.querySelectorAll?.('meta[name="theme-color"]').forEach((tag) => {
    tag.setAttribute("content", theme === "dark" ? "#2a4055" : "#ffffff");
  });
}

const readDom = (): PreferencesSnapshot => {
  const root = document.documentElement;
  const stored = root.dataset.themeChoice;
  return {
    theme: isThemeChoice(stored) ? stored : "system",
    resolvedTheme: root.classList.contains("dark") ? "dark" : "light",
    locale: isLocaleChoice(root.dataset.locale) ? root.dataset.locale : "fr",
    ready: true,
  };
};

const persist = (key: string, value: string) => {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Navigation privée ou stockage refusé : la préférence reste en mémoire.
  }
};

export const getServerSnapshot = (): PreferencesSnapshot => SERVER_SNAPSHOT;

export const getSnapshot = (): PreferencesSnapshot => {
  if (!hydrated && typeof document !== "undefined") {
    hydrated = true;
    snapshot = readDom();
  }
  return snapshot;
};

export const subscribe = (listener: () => void) => {
  if (!listeners.size)
    updateBrowserChrome(
      document.documentElement.classList.contains("dark") ? "dark" : "light"
    );
  listeners.add(listener);
  const media = window.matchMedia("(prefers-color-scheme: dark)");
  const onSystemChange = () => {
    if (snapshot.theme !== "system") return;
    snapshot = { ...snapshot, resolvedTheme: applyTheme("system") };
    emit();
  };
  media.addEventListener("change", onSystemChange);
  return () => {
    listeners.delete(listener);
    media.removeEventListener("change", onSystemChange);
  };
};

export const setTheme = (choice: ThemeChoice) => {
  const resolvedTheme = applyTheme(choice);
  snapshot = { ...snapshot, theme: choice, resolvedTheme, ready: true };
  persist(THEME_STORAGE_KEY, choice);
  emit();
};

export const rememberLocale = (locale: LocaleChoice) => {
  persist(LOCALE_STORAGE_KEY, locale);
  document.cookie = localeCookie(locale);
};

export const setLocale = (locale: LocaleChoice) => {
  const root = document.documentElement;
  root.dataset.locale = locale;
  root.lang = locale === "en" ? "en" : "fr-FR";
  snapshot = { ...snapshot, locale, ready: true };
  rememberLocale(locale);
  emit();
};
