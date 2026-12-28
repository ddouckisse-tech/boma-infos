import { articlePath } from "./article-locale";
import type { LocaleChoice } from "./preferences";

export const SEARCH_MIN = 2;
export const SEARCH_MAX = 120;

export function searchTerm(value?: string | null) {
  // Native maxLength counts UTF-16 code units. Never split the last emoji.
  return (value ?? "")
    .trim()
    .slice(0, SEARCH_MAX)
    .replace(/[\uD800-\uDBFF]$/, "")
    .trimEnd();
}

export function searchQuery(value: string, locale: LocaleChoice) {
  const q = searchTerm(value);
  return q.length < SEARCH_MIN
    ? ""
    : new URLSearchParams({ lang: locale, q }).toString();
}

/** When an English search returns a French-only story, open the available text. */
export function searchResultHref(
  slug: string,
  language: LocaleChoice,
  locale: LocaleChoice
) {
  return (
    articlePath(slug, language) +
    (locale === "en" && language === "fr" ? "?original=1" : "")
  );
}
