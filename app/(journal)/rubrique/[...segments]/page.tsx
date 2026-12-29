import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { SectionSort, TopicRail } from "./section-controls";
import styles from "./rubrique.module.css";
import { Advertising } from "@/components/custom/advertising";
import { ArticleCard } from "@/components/custom/article-card";
import { Container } from "@/components/custom/container";
import { EmptyState } from "@/components/custom/empty-state";
import { FeaturedHero } from "@/components/custom/featured-hero";
import { LocalizedText } from "@/components/custom/localized-text";
import { Pagination } from "@/components/custom/pagination";
import { Section } from "@/components/custom/section";
import { BreadcrumbStructuredData } from "@/components/custom/structured-data";
import { isDemoArticle } from "@/lib/content/demo";
import {
  getNavigation,
  getSectionCounts,
  getSectionPage,
} from "@/lib/content/server";
import { categoryLabel } from "@/lib/i18n";
import {
  buildSections,
  findSection,
  sectionHref,
  subSectionHref,
  type Section as EditorialSection,
  type SubSection,
} from "@/lib/navigation";
import {
  ARTICLES_PER_PAGE,
  DEMO_CONTENT_NOTICE,
  EDITORIAL_ROBOTS,
} from "@/lib/site";

// Littéral et non `REVALIDATE_SECONDS` : Next analyse statiquement les
// exports de configuration de segment et n'en résout pas les identifiants
// importés. La valeur de référence est dans `lib/content/server.ts`.
export const revalidate = 60;
export const dynamicParams = true;

/**
 * Section and sub-section listing (CDC §4.2).
 *
 * **Pagination and sorting live in the path, not in a query string.**
 * `?page=2` would make the route dynamic in Next 16 — every listing rendered
 * per request, straight through to Convex, on the critical path of a reader
 * in Libreville. `/rubrique/espace-pro/page/2` and
 * `/rubrique/espace-pro/anciens` are prerendered, crawlable and cacheable.
 * The sorted variant carries a canonical back to the default order so the two
 * never compete in the index.
 *
 * Grammar accepted:
 *   /rubrique/<section>
 *   /rubrique/<section>/<sous-section>
 *   /rubrique/<section>[/<sous-section>][/anciens][/page/<n>]
 */

const OLDEST = "anciens";

const sectionSearch: Partial<
  Record<string, { title: string; description: string }>
> = {
  politique: {
    title: "Actualités politiques au Gabon",
    description:
      "Suivez les décisions du gouvernement, la vie des institutions, les débats publics et la diplomatie du Gabon avec BOMA Infos.",
  },
  economie: {
    title: "Actualités économiques du Gabon",
    description:
      "Suivez l’économie gabonaise avec BOMA Infos. Entreprises, emploi, investissements, pétrole, mines et finances publiques.",
  },
  societe: {
    title: "Actualités de société au Gabon",
    description:
      "BOMA Infos couvre l’éducation, la santé, l’environnement et la vie quotidienne à Libreville et dans les provinces.",
  },
  tourisme: {
    title: "Tourisme au Gabon",
    description:
      "Retrouvez les actualités et reportages de BOMA Infos sur les destinations du Gabon, ses parcs nationaux, son patrimoine naturel et l’écotourisme.",
  },
  culture: {
    title: "Actualités culturelles du Gabon",
    description:
      "Retrouvez les sorties, la musique, les arts, les livres et le patrimoine du Gabon dans la rubrique culture de BOMA Infos.",
  },
  sport: {
    title: "Actualités sportives du Gabon",
    description:
      "Suivez les Panthères du Gabon, le football et les compétitions sportives nationales et internationales avec BOMA Infos.",
  },
};

function sectionCopy(section: EditorialSection, child?: SubSection) {
  const search = sectionSearch[section.slug];
  if (!child) {
    return search ?? { title: section.label, description: section.description };
  }

  const title =
    search && !/gabon/i.test(child.label)
      ? `${child.label} au Gabon`
      : child.label;
  return {
    title,
    description:
      child.description || search?.description || section.description,
  };
}

type Resolved = {
  section: EditorialSection;
  child?: SubSection;
  page: number;
  order: "recent" | "ancien";
};

function resolve(
  sections: readonly EditorialSection[],
  segments: readonly string[]
): Resolved | null {
  const parts = [...segments];
  if (parts.length === 0) return null;

  const section = findSection(sections, parts.shift() as string);
  if (!section) return null;

  let child: SubSection | undefined;
  if (parts.length > 0 && parts[0] !== OLDEST && parts[0] !== "page") {
    child = section.children.find((item) => item.slug === parts[0]);
    if (!child) return null;
    parts.shift();
  }

  let order: "recent" | "ancien" = "recent";
  if (parts[0] === OLDEST) {
    order = "ancien";
    parts.shift();
  }

  let page = 1;
  if (parts.length > 0) {
    if (parts[0] !== "page" || parts.length !== 2) return null;
    const parsed = Number(parts[1]);
    if (!Number.isInteger(parsed) || parsed < 2 || parsed > 999) return null;
    page = parsed;
  }

  return { section, child, page, order };
}

function buildHref(
  section: string,
  child: string | undefined,
  order: "recent" | "ancien",
  page: number
): string {
  const parts = ["/rubrique", section];
  if (child) parts.push(child);
  if (order === "ancien") parts.push(OLDEST);
  if (page > 1) parts.push("page", String(page));
  return parts.join("/");
}

export async function generateStaticParams() {
  // Les premières pages de chaque rubrique et sous-rubrique sont prégénérées.
  // Les pages 2 et suivantes, et l'ordre inverse, sont rendues à la demande
  // puis mises en cache : les prégénérer toutes multiplierait le temps de
  // compilation pour des pages que peu de lecteurs ouvrent.
  const sections = buildSections(await getNavigation());
  return sections.flatMap((section) => [
    { segments: [section.slug] },
    ...section.children.map((child) => ({
      segments: [section.slug, child.slug],
    })),
  ]);
}

export async function generateMetadata({
  params,
}: PageProps<"/rubrique/[...segments]">): Promise<Metadata> {
  const { segments } = await params;
  const sections = buildSections(await getNavigation());
  const resolved = resolve(sections, segments);
  if (!resolved) return { title: "Rubrique introuvable" };

  const { section, child, page, order } = resolved;
  const { items, page: actualPage } = await getSectionPage(
    section.slug,
    child?.slug,
    page,
    ARTICLES_PER_PAGE,
    order
  );
  const copy = sectionCopy(section, child);
  const title =
    actualPage > 1 ? `${copy.title} (page ${actualPage})` : copy.title;
  const canonical = buildHref(section.slug, child?.slug, "recent", actualPage);
  const indexable =
    order === "recent" &&
    page === actualPage &&
    items.some(({ slug }) => !isDemoArticle(slug));

  return {
    title,
    description: copy.description,
    alternates: {
      // L'ordre inverse est une commodité de lecture, pas une page distincte :
      // sa valeur canonique est celle de l'ordre par défaut.
      canonical,
    },
    robots: indexable ? EDITORIAL_ROBOTS : { index: false, follow: true },
    openGraph: {
      type: "website",
      title,
      description: copy.description,
      url: canonical,
    },
  };
}

export default async function SectionPage({
  params,
}: PageProps<"/rubrique/[...segments]">) {
  const { segments } = await params;
  const sections = buildSections(await getNavigation());
  const resolved = resolve(sections, segments);
  if (!resolved) notFound();

  const { section, child, page, order } = resolved;
  const heading: Record<string, string> = {
    politique: "Politique au Gabon",
    economie: "Économie du Gabon",
    societe: "Société au Gabon",
    tourisme: "Tourisme au Gabon",
    culture: "Culture au Gabon",
    sport: "Sport au Gabon",
    environnement: "Environnement",
  };
  const [list, counts] = await Promise.all([
    getSectionPage(section.slug, child?.slug, page, ARTICLES_PER_PAGE, order),
    getSectionCounts(),
  ]);

  const countFor = (slug: string) =>
    counts.find((entry) => entry.slug === slug)?.count ?? 0;

  const trail = [
    { name: "Accueil", href: "/" },
    { name: section.label, href: sectionHref(section.slug) },
    ...(child
      ? [
          {
            name: child.label,
            href: subSectionHref(section.slug, child.slug),
          },
        ]
      : []),
  ];

  const lead =
    list.page === 1 && order === "recent" ? list.items[0] : undefined;
  const remaining = lead ? list.items.slice(1) : list.items;

  const topics = [{ slug: "", label: "Tout" }, ...section.children];
  return (
    <>
      <BreadcrumbStructuredData trail={trail} />
      <Container as="header" className={styles.header}>
        <div className={styles.bar}>
          <h1>
            <LocalizedText
              fr={heading[section.slug] ?? section.label}
              en={categoryLabel("en", section.slug, section.label)}
            />
            {child && (
              <span className="sr-only">
                {" "}
                —{" "}
                <LocalizedText
                  fr={child.label}
                  en={categoryLabel("en", child.slug, child.label)}
                />
              </span>
            )}
          </h1>
          <SectionSort
            recent={buildHref(section.slug, child?.slug, "recent", 1)}
            oldest={buildHref(section.slug, child?.slug, "ancien", 1)}
            ascending={order === "ancien"}
          />
          <noscript>
            <Link
              prefetch={false}
              href={buildHref(
                section.slug,
                child?.slug,
                order === "ancien" ? "recent" : "ancien",
                1
              )}
            >
              {order === "ancien" ? (
                <LocalizedText fr="Plus récents" en="Newest" />
              ) : (
                <LocalizedText fr="Plus anciens" en="Oldest" />
              )}
            </Link>
          </noscript>
        </div>
        {section.children.length > 0 && (
          <TopicRail active={child?.slug ?? ""}>
            {topics.map((item) => (
              <li key={item.slug}>
                <Link
                  href={buildHref(
                    section.slug,
                    item.slug || undefined,
                    order,
                    1
                  )}
                  prefetch={false}
                  aria-current={
                    (child?.slug ?? "") === item.slug ? "page" : undefined
                  }
                >
                  <LocalizedText
                    fr={item.label}
                    en={
                      item.slug
                        ? categoryLabel("en", item.slug, item.label)
                        : "All"
                    }
                  />
                  <span data-numeric>
                    {countFor(item.slug || section.slug)}
                  </span>
                </Link>
              </li>
            ))}
          </TopicRail>
        )}
      </Container>

      <Section spacing="compact" className={styles.feed}>
        {list.items.some(({ slug }) => isDemoArticle(slug)) && (
          <div
            role="note"
            data-nosnippet=""
            className="mb-5 rounded-md border border-border bg-surface-muted p-3 type-small text-muted-foreground"
          >
            <LocalizedText
              fr={DEMO_CONTENT_NOTICE.articleFr}
              en={DEMO_CONTENT_NOTICE.articleEn}
            />
          </div>
        )}
        {list.items.length === 0 ? (
          <>
            <div className="lc-fr" lang="fr">
              <EmptyState
                title="Aucun article publié dans cette rubrique"
                description="Retrouvez les dernières publications sur la page d’accueil."
                action={
                  <Link
                    href="/"
                    prefetch={false}
                    className="inline-flex items-center rounded-md bg-primary px-4 type-small font-semibold text-primary-foreground transition-colors touch-target hover:bg-primary/90"
                  >
                    Revenir à l&apos;accueil
                  </Link>
                }
              />
            </div>
            <div className="lc-en" lang="en">
              <EmptyState
                title="No published articles in this section"
                description="Find our latest stories on the home page."
                action={
                  <Link
                    href="/"
                    prefetch={false}
                    className="inline-flex items-center rounded-md bg-primary px-4 type-small font-semibold text-primary-foreground transition-colors touch-target hover:bg-primary/90"
                  >
                    Back to home
                  </Link>
                }
              />
            </div>
          </>
        ) : (
          <>
            {list.page > 1 && (
              <p className="mb-2 type-small text-muted-foreground">
                <LocalizedText
                  fr={`Page ${list.page} sur ${list.pageCount}`}
                  en={`Page ${list.page} of ${list.pageCount}`}
                />
              </p>
            )}
            {lead && (
              <div
                className={styles.lead}
                data-nosnippet={isDemoArticle(lead.slug) ? "" : undefined}
              >
                <FeaturedHero article={lead} showCategory={false} />
              </div>
            )}
            {remaining.length > 0 && (
              <ul className="news-card-grid news-card-grid--listing">
                {remaining.map((article) => (
                  <li
                    key={article.slug}
                    className="min-w-0"
                    data-nosnippet={
                      isDemoArticle(article.slug) ? "" : undefined
                    }
                  >
                    <ArticleCard
                      article={article}
                      headingLevel={2}
                      showCategory={false}
                    />
                  </li>
                ))}
              </ul>
            )}
            <Pagination
              page={list.page}
              pageCount={list.pageCount}
              hrefFor={(target) =>
                buildHref(section.slug, child?.slug, order, target)
              }
            />
          </>
        )}
      </Section>
      {list.items.length >= 4 && (
        <Advertising
          placement="listing"
          pageKey={`/rubrique/${segments.join("/")}`}
          className="mx-auto my-10 w-[calc(100%-2rem)] max-w-[728px] md:my-14"
        />
      )}
    </>
  );
}
