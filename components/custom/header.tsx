import Link from "next/link";
import { AccessMenu } from "@/components/custom/access-menu";
import { BrandWordmark } from "@/components/custom/brand-wordmark";
import { Container } from "@/components/custom/container";
import { LocalizedText } from "@/components/custom/localized-text";
import { MegaMenu } from "@/components/custom/mega-menu";
import { MobileNav } from "@/components/custom/mobile-nav";
import { LocaleToggle } from "@/components/custom/locale-toggle";
import { SearchDialog } from "@/components/custom/search-dialog";
import { ThemeToggle } from "@/components/custom/theme-toggle";
import { NAV_STATIC_PAGES } from "@/lib/site";
import { type Section } from "@/lib/navigation";

export function Header({ sections }: { sections: readonly Section[] }) {
  return (
    <header className="journal-masthead lg:sticky lg:top-0 lg:z-40">
      <div className="journal-masthead__brand">
        <Container className="flex min-h-[60px] items-center justify-between gap-2 py-2 sm:gap-4 lg:min-h-[76px]">
          <BrandWordmark className="w-[min(36vw,136px)] lg:w-52" />

          <div className="flex shrink-0 items-center gap-1 sm:gap-2">
            <Link
              href="/en-images"
              prefetch={false}
              className="hidden px-2 text-sm font-semibold lg:inline-flex"
            >
              <LocalizedText fr="En images" en="In pictures" />
            </Link>
            <Link
              href="/favoris"
              prefetch={false}
              className="hidden px-2 text-sm font-semibold lg:inline-flex"
            >
              <LocalizedText fr="Favoris" en="Bookmarks" />
            </Link>
            <SearchDialog className="journal-control inline-flex" />
            <ThemeToggle compact className="journal-control" />

            <div className="hidden lg:contents">
              <LocaleToggle className="journal-control" />
              <AccessMenu />
            </div>
          </div>
        </Container>
      </div>

      <div className="journal-masthead__nav">
        <Container className="hidden lg:block">
          <MegaMenu sections={sections} />
        </Container>
        <MobileNav sections={sections} pages={NAV_STATIC_PAGES} />
      </div>
    </header>
  );
}
