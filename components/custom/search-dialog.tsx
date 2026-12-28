"use client";

import { useEffect, useId, useRef, useState } from "react";
import Link from "next/link";
import { Search } from "lucide-react";
import { CloseButton } from "@/components/custom/close-button";
import { Modal } from "@/components/custom/modal";
import {
  SEARCH_MIN,
  SEARCH_MAX,
  searchQuery,
  searchResultHref,
  searchTerm,
} from "@/lib/public-search";
import type { LocaleChoice } from "@/lib/preferences";
import { usePreferences } from "@/components/providers/preferences-provider";
import { cx } from "@/lib/cx";
import { categoryLabel, localize } from "@/lib/i18n";

/**
 * The classes shadcn's `Label` and `Input` produced here once merged with this
 * component's overrides — computed with the `cn` engine, frozen as native
 * elements so the search box stops shipping Radix and the merge engine to
 * every reader (§5.4). Visually identical.
 */
const FIELD_LABEL =
  "flex items-center gap-2 text-sm leading-none font-medium select-none group-data-[disabled=true]:pointer-events-none group-data-[disabled=true]:opacity-50 peer-disabled:cursor-not-allowed peer-disabled:opacity-50 type-small";
const FIELD_INPUT =
  "w-full min-w-0 rounded-lg border border-input bg-transparent px-2.5 py-1 text-base transition-colors outline-none file:inline-flex file:h-6 file:border-0 file:bg-transparent file:text-sm file:font-medium file:text-foreground placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:cursor-not-allowed disabled:bg-input/50 disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20 md:text-sm dark:bg-input/30 dark:disabled:bg-input/80 dark:aria-invalid:border-destructive/50 dark:aria-invalid:ring-destructive/40 h-11 type-body";

type Hit = {
  slug: string;
  title: string;
  language: "en" | "fr";
  categorySlug: string;
  categoryName: string;
  readingMinutes: number;
};

/**
 * Search, from anywhere (`Cmd+K` / `Ctrl+K`).
 *
 * Three deliberate choices:
 *
 *  - the trigger is a **link to `/recherche`**, upgraded to a dialog only
 *    once the script has run. Without JavaScript, on an old Safari with no
 *    `showModal`, or while the page is still hydrating, clicking it lands on
 *    the real search page (CDC §5.5 — the journal degrades, it does not
 *    break);
 *  - results come from `/api/recherche`, which runs the Convex full-text
 *    query server-side, so no database client ships to the browser;
 *  - the box is a native `<dialog>`, not a Radix primitive: same modality,
 *    same focus trap, none of the JavaScript (§5.4).
 *
 * Typing is debounced at 250 ms and every request is abortable, so a reader
 * on a slow link never queues eight round trips while typing one word.
 */
export function SearchDialog({ className }: { className?: string }) {
  const { locale, ready } = usePreferences();
  const inputId = useId();
  const [open, setOpen] = useState(false);
  const [term, setTerm] = useState("");
  const trigger = useRef<HTMLAnchorElement | null>(null);
  const field = useRef<HTMLInputElement | null>(null);
  const inputValue = searchTerm(term);
  const query = searchQuery(term, locale);
  const statusId = `${inputId}-etat`;
  const searchHref = ready ? `/recherche?lang=${locale}` : "/recherche";

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        event.defaultPrevented ||
        event.isComposing ||
        event.repeat ||
        event.key?.toLowerCase() !== "k" ||
        !(event.metaKey || event.ctrlKey) ||
        (!open && document.querySelector("dialog[open]"))
      )
        return;
      event.preventDefault();
      if (!supportsDialog()) trigger.current?.click();
      else setOpen(!open);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open]);

  useEffect(() => {
    if (open) {
      field.current?.focus();
      field.current?.select();
    }
  }, [open]);

  return (
    <>
      <Link
        ref={trigger}
        href={searchHref}
        prefetch={false}
        aria-haspopup="dialog"
        aria-keyshortcuts="Control+k Meta+k"
        aria-expanded={open}
        onNavigate={(event) => {
          if (!supportsDialog()) return;
          event.preventDefault();
          setOpen(true);
        }}
        className={cx(
          "items-center justify-center gap-2 rounded-md border border-border px-2 text-foreground transition-colors touch-target hover:border-border-strong hover:text-foreground min-[380px]:px-3",
          className ?? "inline-flex"
        )}
      >
        <Search aria-hidden="true" className="size-4 shrink-0" />
        <span className="hidden type-small lg:inline">
          {localize(locale, { fr: "Rechercher", en: "Search" })}
        </span>
        <span className="sr-only lg:hidden">
          {localize(locale, {
            fr: "Rechercher sur le site",
            en: "Search the site",
          })}
        </span>
      </Link>

      <Modal
        open={open}
        onClose={() => setOpen(false)}
        label={localize(locale, {
          fr: "Rechercher un article",
          en: "Search for an article",
        })}
        variant="panel"
      >
        <div
          className="p-4 [overflow-wrap:anywhere] sm:p-5"
          lang={locale}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) {
              if (event.key === "Escape") event.stopPropagation();
              return;
            }
            if (
              event.altKey ||
              event.metaKey ||
              event.ctrlKey ||
              event.shiftKey
            )
              return;
            if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
            const links = Array.from(
              event.currentTarget.querySelectorAll<HTMLAnchorElement>("a[href]")
            );
            const target = event.target;
            if (
              !links.length ||
              (target !== field.current &&
                !(target instanceof HTMLAnchorElement))
            )
              return;
            const controls = [field.current, ...links];
            const index = controls.findIndex((control) => control === target);
            if (index < 0) return;
            event.preventDefault();
            const step = event.key === "ArrowDown" ? 1 : -1;
            controls[
              (index + step + controls.length) % controls.length
            ]?.focus();
          }}
        >
          <div className="flex items-start justify-between gap-4">
            <div className="min-w-0">
              <p className="font-display type-h3">
                {localize(locale, { fr: "Rechercher", en: "Search" })}
              </p>
              <p className="type-small text-muted-foreground">
                {localize(locale, {
                  fr: "Titres, chapôs et corps des articles publiés.",
                  en: "Titles, summaries and text of published articles.",
                })}
              </p>
            </div>
            <CloseButton onClick={() => setOpen(false)} />
          </div>

          <form
            method="get"
            action="/recherche"
            role="search"
            className="mt-3 grid gap-2"
            onSubmit={(event) => {
              if (query) return;
              event.preventDefault();
              field.current?.focus();
            }}
          >
            <input type="hidden" name="lang" value={locale} />
            <label htmlFor={inputId} data-slot="label" className={FIELD_LABEL}>
              {localize(locale, { fr: "Mots-clés", en: "Keywords" })}
            </label>
            <div className="flex items-center gap-2">
              <input
                ref={field}
                data-slot="input"
                id={inputId}
                name="q"
                type="search"
                enterKeyHint="search"
                autoComplete="off"
                required
                minLength={SEARCH_MIN}
                maxLength={SEARCH_MAX}
                value={term}
                onChange={(event) => setTerm(event.target.value)}
                placeholder={localize(locale, {
                  fr: "Ex. : Libreville, parcs nationaux, football…",
                  en: "E.g. Libreville, national parks, football…",
                })}
                aria-describedby={statusId}
                className={FIELD_INPUT}
              />
              <button
                type="submit"
                aria-label={localize(locale, {
                  fr: "Lancer la recherche",
                  en: "Run search",
                })}
                disabled={!query}
                className="inline-flex size-11 shrink-0 items-center justify-center rounded-lg bg-primary text-primary-foreground hover:opacity-90 disabled:opacity-50"
              >
                <Search aria-hidden="true" className="size-4" />
              </button>
            </div>
          </form>

          {open && query ? (
            <SearchMatches
              key={query}
              query={query}
              value={inputValue}
              locale={locale}
              statusId={statusId}
              onClose={() => setOpen(false)}
            />
          ) : (
            <p
              id={statusId}
              role="status"
              className="mt-2 type-small text-muted-foreground"
            >
              {localize(locale, {
                fr: "Saisissez au moins deux caractères.",
                en: "Enter at least two characters.",
              })}
            </p>
          )}
        </div>
      </Modal>
    </>
  );
}

function supportsDialog() {
  return (
    typeof HTMLDialogElement !== "undefined" &&
    typeof HTMLDialogElement.prototype.showModal === "function"
  );
}

/** One mounted result list per term and language. Unmounting immediately
 * hides old matches and cancels both the debounce timer and the fetch. */
function SearchMatches({
  query,
  value,
  locale,
  statusId,
  onClose,
}: {
  query: string;
  value: string;
  locale: LocaleChoice;
  statusId: string;
  onClose: () => void;
}) {
  const [hits, setHits] = useState<Hit[] | null>();
  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      try {
        const response = await fetch(`/api/recherche?${query}`, {
          signal: controller.signal,
        });
        if (!response.ok) throw new Error(String(response.status));
        const payload = await response.json();
        if (!controller.signal.aborted) {
          setHits(
            payload.term === value && Array.isArray(payload.results)
              ? payload.results
              : null
          );
        }
      } catch {
        if (!controller.signal.aborted) setHits(null);
      }
    }, 250);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [query, value]);

  return (
    <>
      <p
        id={statusId}
        role="status"
        className="mt-2 type-small text-muted-foreground"
      >
        {hits === undefined
          ? localize(locale, { fr: "Recherche en cours…", en: "Searching…" })
          : hits === null
            ? localize(locale, {
                fr: "La recherche est momentanément indisponible.",
                en: "Search is temporarily unavailable.",
              })
            : hits.length === 0
              ? localize(locale, {
                  fr: `Aucun article ne correspond à « ${value} ».`,
                  en: `No article matches “${value}”.`,
                })
              : localize(locale, {
                  fr: `${hits.length} article${hits.length > 1 ? "s" : ""} trouvé${hits.length > 1 ? "s" : ""}.`,
                  en: `${hits.length} article${hits.length > 1 ? "s" : ""} found.`,
                })}
      </p>
      {hits && hits.length > 0 && (
        <ul className="-mx-2 mt-2 max-h-[42dvh] divide-y divide-border overflow-y-auto overscroll-contain">
          {hits.map((hit) => (
            <li key={hit.slug}>
              <Link
                href={searchResultHref(hit.slug, hit.language, locale)}
                prefetch={false}
                onNavigate={onClose}
                className="flex min-h-11 flex-col justify-center rounded-md px-2 py-2 hover:bg-surface-muted focus-visible:bg-surface-muted focus-visible:outline-offset-[-2px]"
              >
                <span
                  lang={hit.language}
                  className="type-small font-semibold text-foreground"
                >
                  {hit.title}
                </span>
                <span className="type-small text-muted-foreground">
                  {categoryLabel(locale, hit.categorySlug, hit.categoryName)} ·{" "}
                  {localize(locale, {
                    fr: `${hit.readingMinutes} min`,
                    en: `${hit.readingMinutes} min read`,
                  })}
                  {locale === "en" && hit.language === "fr" && " · In French"}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
      <Link
        href={`/recherche?${query}`}
        prefetch={false}
        onNavigate={onClose}
        className="mt-3 inline-flex w-full items-center justify-center rounded-md border border-border px-4 type-small font-semibold transition-colors touch-target hover:bg-surface-muted"
      >
        {localize(locale, {
          fr: "Voir tous les résultats",
          en: "View all results",
        })}
      </Link>
    </>
  );
}
