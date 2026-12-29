"use client";

import { useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  ChevronDown,
  Menu,
  House,
  Radio,
  Images,
  Bookmark,
} from "lucide-react";
import { CloseButton } from "@/components/custom/close-button";
import { Modal } from "@/components/custom/modal";
import { usePreferences } from "@/components/providers/preferences-provider";
import { categoryLabel, navigationLabel } from "@/lib/i18n";
import { sectionHref, subSectionHref, type Section } from "@/lib/navigation";

/**
 * Drawer navigation, shown below the `lg` breakpoint.
 *
 * Two Radix primitives are deliberately absent. The drawer is a native
 * `<dialog>` (see `components/custom/modal.tsx`) and the sub-sections
 * collapse into native `<details>`: the browser already implements both
 * patterns — modality, focus trap, Escape, `aria-expanded` — and dropping
 * the primitives takes their runtime off every page of the site (CDC §5.4).
 * The sections stay reachable without scrolling on a 320 px screen.
 */
export function MobileNav({
  sections,
  pages,
}: {
  sections: readonly Section[];
  pages: readonly { label: string; href: string }[];
}) {
  const path = usePathname();
  const [open, setOpen] = useState(false);
  const { locale } = usePreferences();
  const english = locale === "en";

  const leafLink =
    "flex min-h-11 items-center rounded-xs px-4 type-small text-muted-foreground hover:bg-surface-muted hover:text-foreground";

  const close = () => setOpen(false);

  return (
    <>
      <nav
        aria-label={english ? "Quick access" : "Accès rapide"}
        className="reader-dock lg:hidden"
      >
        {(
          [
            ["/", "La une", "Home", House],
            ["/fil", "Le fil", "Latest", Radio],
            ["/en-images", "Médias", "Media", Images],
            ["/favoris", "Favoris", "Saved", Bookmark],
          ] as const
        ).map(([url, fr, en, Icon]) => (
          <Link
            key={url}
            href={url}
            prefetch={false}
            aria-current={path === url ? "page" : undefined}
          >
            <Icon aria-hidden="true" size={21} />
            {english ? en : fr}
          </Link>
        ))}
        <button
          type="button"
          onClick={() => setOpen(true)}
          aria-expanded={open}
          aria-haspopup="dialog"
        >
          <Menu aria-hidden="true" size={21} />
          Menu
        </button>
      </nav>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-expanded={open}
        aria-haspopup="dialog"
        className="journal-control inline-flex items-center justify-center rounded-md border border-border text-foreground transition-colors touch-target hover:bg-surface-muted lg:hidden"
      >
        <Menu aria-hidden="true" className="size-5" />
        <span className="sr-only">
          {english ? "Open navigation menu" : "Ouvrir le menu de navigation"}
        </span>
      </button>

      <Modal
        open={open}
        onClose={close}
        label={english ? "Navigation menu" : "Menu de navigation"}
        variant="drawer"
        className="pb-[env(safe-area-inset-bottom)]"
      >
        <div className="flex items-center justify-between gap-4 border-b border-border p-4">
          <div className="min-w-0">
            <p className="font-display type-h3">Navigation</p>
          </div>
          <CloseButton onClick={close} />
        </div>

        <nav
          aria-label={english ? "Main navigation" : "Navigation principale"}
          className="p-2"
        >
          <ul className="flex flex-col">
            {sections.map((section) =>
              section.children.length > 0 ? (
                <li key={section.slug} className="border-b border-border">
                  <details className="group/section">
                    <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 px-2 font-display type-body font-semibold [&::-webkit-details-marker]:hidden">
                      {categoryLabel(locale, section.slug, section.label)}
                      <ChevronDown
                        aria-hidden="true"
                        className="size-4 shrink-0 transition-transform group-open/section:rotate-180"
                      />
                    </summary>
                    <ul className="flex flex-col pb-2">
                      <li>
                        <Link
                          href={sectionHref(section.slug)}
                          onClick={close}
                          className="flex min-h-11 items-center rounded-xs px-4 type-small font-semibold text-accent hover:bg-surface-muted"
                        >
                          {english ? "View full section" : "Toute la rubrique"}
                        </Link>
                      </li>
                      {section.children.map((child) => (
                        <li key={child.slug}>
                          <Link
                            href={subSectionHref(section.slug, child.slug)}
                            onClick={close}
                            className={leafLink}
                          >
                            {categoryLabel(locale, child.slug, child.label)}
                          </Link>
                        </li>
                      ))}
                    </ul>
                  </details>
                </li>
              ) : (
                <li key={section.slug} className="border-b border-border">
                  <Link
                    href={sectionHref(section.slug)}
                    onClick={close}
                    className="flex min-h-11 items-center px-2 font-display type-body font-semibold hover:bg-surface-muted"
                  >
                    {categoryLabel(locale, section.slug, section.label)}
                  </Link>
                </li>
              )
            )}
          </ul>

          <ul className="mt-2 flex flex-col">
            {pages.map((page) => (
              <li key={page.href}>
                <Link href={page.href} onClick={close} className={leafLink}>
                  {navigationLabel(locale, page.href, page.label)}
                </Link>
              </li>
            ))}
            <li>
              <Link href="/newsletter" onClick={close} className={leafLink}>
                Newsletter
              </Link>
            </li>
            <li className="sm:hidden">
              <Link href="/connexion" onClick={close} className={leafLink}>
                {english
                  ? "Sign in and company workspace"
                  : "Connexion et espace entreprise"}
              </Link>
            </li>
          </ul>
        </nav>
      </Modal>
    </>
  );
}
