"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Bookmark,
  ChevronDown,
  ChevronRight,
  House,
  Images,
  LayoutGrid,
  Radio,
  Search,
  Type,
  UserRound,
} from "lucide-react";
import { CloseButton } from "@/components/custom/close-button";
import { LocaleToggle } from "@/components/custom/locale-toggle";
import { Modal } from "@/components/custom/modal";
import { ThemeToggle } from "@/components/custom/theme-toggle";
import { usePreferences } from "@/components/providers/preferences-provider";
import { categoryLabel, navigationLabel } from "@/lib/i18n";
import { sectionHref, subSectionHref, type Section } from "@/lib/navigation";
import { READER_SIZE_KEY } from "@/lib/preferences";

type Sheet = "sections" | "account";
type Props = {
  sections: readonly Section[];
  pages: readonly { label: string; href: string }[];
};

/** Le sous-menu suit le journal. Seuls les cinq accès du bas restent fixes. */
export function MobileNav(props: Props) {
  const path = usePathname();
  return <Navigation key={path} path={path} {...props} />;
}

function Navigation({ sections, pages, path }: Props & { path: string }) {
  const { locale } = usePreferences();
  const en = locale === "en";
  const [panel, setPanel] = useState<Sheet | null>(null);
  const [expanded, setExpanded] = useState("");
  const [large, setLarge] = useState(false);
  const rail = useRef<HTMLElement>(null);
  const active = sections.find(
    (section) =>
      path === sectionHref(section.slug) ||
      path.startsWith(sectionHref(section.slug) + "/")
  );
  const inSections = !!active || path === "/en-images";
  const topics = en ? "Sections" : "Rubriques";
  const account = en ? "Account" : "Compte";
  const close = () => setPanel(null);

  useEffect(() => {
    // Recentrer uniquement le défilement horizontal. Ne pas déplacer la page.
    const strip = rail.current;
    const tab = strip?.querySelector<HTMLElement>('[aria-current="page"]');
    if (strip && tab)
      strip.scrollLeft =
        tab.getBoundingClientRect().left -
        strip.getBoundingClientRect().left +
        strip.scrollLeft -
        (strip.clientWidth - tab.offsetWidth) / 2;
    const desktop = window.matchMedia("(min-width: 64rem)");
    const resize = () => {
      if (desktop.matches) setPanel(null);
    };
    desktop.addEventListener("change", resize);
    return () => desktop.removeEventListener("change", resize);
  }, [path, active?.slug]);

  const open = (sheet: Sheet) => {
    setExpanded(active?.slug ?? "");
    setLarge(document.documentElement.dataset.readerSize === "large");
    setPanel(sheet);
  };
  const changeSize = () => {
    const size = large ? "standard" : "large";
    document.documentElement.dataset.readerSize = size;
    setLarge(!large);
    try {
      localStorage.setItem(READER_SIZE_KEY, size);
    } catch {
      /* Le réglage reste actif dans cet onglet. */
    }
  };
  const search = (
    <Link
      className="reader-row"
      prefetch={false}
      href={"/recherche?lang=" + locale}
      onClick={close}
    >
      <Search aria-hidden="true" size={18} />
      {en ? "Search" : "Rechercher"}
      <ChevronRight aria-hidden="true" size={16} />
    </Link>
  );
  return (
    <>
      {sections.length > 0 && (
        <nav
          ref={rail}
          aria-label={en ? "Main sections" : "Rubriques principales"}
          className="journal-quick-nav lg:hidden"
        >
          <Link
            className="front-tab"
            href="/"
            prefetch={false}
            aria-current={path === "/" ? "page" : undefined}
          >
            {en ? "Home" : "À la une"}
          </Link>
          {sections.map((s) => (
            <Link
              className="front-tab"
              key={s.slug}
              href={sectionHref(s.slug)}
              prefetch={false}
              aria-current={active === s ? "page" : undefined}
            >
              {categoryLabel(locale, s.slug, s.label)}
            </Link>
          ))}
        </nav>
      )}
      <nav
        aria-label={en ? "Quick access" : "Accès rapide"}
        className="reader-dock lg:hidden"
      >
        <Link
          href="/"
          prefetch={false}
          aria-current={path === "/" ? "page" : undefined}
        >
          <House aria-hidden="true" size={20} />
          {en ? "Home" : "La une"}
        </Link>
        <Link
          href="/fil"
          prefetch={false}
          aria-current={path === "/fil" ? "page" : undefined}
        >
          <Radio aria-hidden="true" size={20} />
          {en ? "Latest" : "Le fil"}
        </Link>
        <button
          type="button"
          aria-expanded={panel === "sections"}
          aria-haspopup="dialog"
          aria-current={inSections ? "true" : undefined}
          onClick={() => open("sections")}
        >
          <LayoutGrid aria-hidden="true" size={20} />
          {topics}
        </button>
        <Link
          href="/favoris"
          prefetch={false}
          aria-current={path === "/favoris" ? "page" : undefined}
        >
          <Bookmark aria-hidden="true" size={20} />
          {en ? "Saved" : "Favoris"}
        </Link>
        <button
          type="button"
          aria-haspopup="dialog"
          aria-expanded={panel === "account"}
          onClick={() => open("account")}
        >
          <UserRound aria-hidden="true" size={20} />
          {account}
        </button>
      </nav>
      <Modal
        variant="panel"
        className="reader-sheet"
        open={panel !== null}
        onClose={close}
        label={panel === "sections" ? topics : account}
      >
        <div className="reader-sheet__body">
          <div className="reader-sheet__title">
            <h2>{panel === "sections" ? topics : account}</h2>
            <CloseButton onClick={close} />
          </div>
          {panel === "sections" && (
            <nav aria-label={topics}>
              <div className="reader-shortcuts">
                {search}
                <Link
                  className="reader-row"
                  href="/en-images"
                  prefetch={false}
                  onClick={close}
                  aria-current={path === "/en-images" ? "page" : undefined}
                >
                  <Images aria-hidden="true" size={18} />
                  {en ? "Media" : "Médias"}
                  <ChevronRight aria-hidden="true" size={16} />
                </Link>
              </div>
              <div className="reader-topics">
                {sections.map((section) => {
                  const label = categoryLabel(
                    locale,
                    section.slug,
                    section.label
                  );
                  const showing = expanded === section.slug;
                  return (
                    <div
                      key={section.slug}
                      className="reader-topic"
                      data-open={showing}
                    >
                      <div>
                        <Link
                          prefetch={false}
                          href={sectionHref(section.slug)}
                          onClick={close}
                          aria-current={active === section ? "page" : undefined}
                        >
                          {label}
                        </Link>
                        {section.children.length > 0 && (
                          <button
                            type="button"
                            aria-label={
                              (en ? "Subsections of " : "Sous-rubriques de ") +
                              label
                            }
                            aria-expanded={showing}
                            onClick={() =>
                              setExpanded(showing ? "" : section.slug)
                            }
                          >
                            <ChevronDown size={16} aria-hidden="true" />
                          </button>
                        )}
                      </div>
                      {showing && section.children.length > 0 && (
                        <div className="reader-children">
                          {section.children.map((child) => {
                            const href = subSectionHref(
                              section.slug,
                              child.slug
                            );
                            return (
                              <Link
                                key={href}
                                href={href}
                                aria-current={
                                  path === href ? "page" : undefined
                                }
                                onClick={close}
                                prefetch={false}
                              >
                                {categoryLabel(locale, child.slug, child.label)}
                              </Link>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
              <div className="reader-links">
                {pages.map((page) => (
                  <Link
                    key={page.href}
                    prefetch={false}
                    href={page.href}
                    onClick={close}
                  >
                    {navigationLabel(locale, page.href, page.label)}
                  </Link>
                ))}
              </div>
            </nav>
          )}
          {panel === "account" && (
            <div>
              <Link
                className="reader-row"
                href="/compte"
                prefetch={false}
                onClick={close}
              >
                <UserRound size={18} aria-hidden="true" />
                {en ? "My profile" : "Mon profil"}
                <ChevronRight size={16} aria-hidden="true" />
              </Link>
              <Link
                className="reader-row"
                href="/favoris"
                prefetch={false}
                onClick={close}
              >
                <Bookmark size={18} aria-hidden="true" />
                {en ? "Saved articles" : "Mes favoris"}
                <ChevronRight size={16} aria-hidden="true" />
              </Link>
              <div className="reader-row">
                {en ? "Appearance" : "Apparence"}
                <ThemeToggle compact />
              </div>
              <button
                type="button"
                className="reader-row"
                aria-pressed={large}
                onClick={changeSize}
              >
                <Type size={18} aria-hidden="true" />
                {en ? "Text size" : "Taille du texte"}
                <span>{large ? (en ? "Large" : "Grande") : "Standard"}</span>
              </button>
              <div className="reader-row">
                {en ? "Language" : "Langue"}
                <LocaleToggle />
              </div>
              {search}
              <Link
                className="reader-row"
                prefetch={false}
                href="/newsletter"
                onClick={close}
              >
                Newsletter
                <ChevronRight size={16} aria-hidden="true" />
              </Link>
              <div className="reader-links">
                <Link href="/connexion" prefetch={false} onClick={close}>
                  {en ? "Sign in" : "Se connecter"}
                </Link>
                <Link
                  href="/inscription-entreprise"
                  prefetch={false}
                  onClick={close}
                >
                  {en ? "Register a company" : "Inscription entreprise"}
                </Link>
              </div>
            </div>
          )}
        </div>
      </Modal>
    </>
  );
}
