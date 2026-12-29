import "server-only";
import { cache } from "react";
import { ConvexHttpClient } from "convex/browser";
import { api } from "@/convex/_generated/api";
import type {
  FunctionArgs,
  FunctionReference,
  FunctionReturnType,
} from "convex/server";
import type { LocaleChoice } from "@/lib/preferences";
import {
  bundledArticleEnglish,
  bundledEnglishSearch,
  hasBundledEditorialEdition,
  withArticleEdition,
  withArticleSummaryEdition,
  withAuthorEdition,
} from "@/lib/content/article-editions";
import type { MediaAsset } from "@/lib/media";

/**
 * Server-side access to the journal.
 *
 * The public pages are React **Server** Components: they read Convex over
 * HTTP while rendering, and the result is baked into an ISR page. The Convex
 * *browser* client is therefore never shipped — that is worth roughly 60 Ko
 * of JavaScript on every page, and the budget of CAHIER-DES-CHARGES.md §5.4
 * leaves no room for it.
 *
 * `cache()` deduplicates a query inside one render pass (the masthead and the
 * page body both need the section tree); ISR deduplicates across readers.
 */

const url = process.env.NEXT_PUBLIC_CONVEX_URL;

/** Cache lifetime for feeds. News and article pages refresh every minute. */
export const REVALIDATE_SECONDS = 300;

class ContentUnavailableError extends Error {
  constructor(functionName: string, cause: unknown) {
    super(
      `Le journal n'a pas pu être lu depuis Convex (${functionName}). ` +
        `Vérifiez NEXT_PUBLIC_CONVEX_URL et que les fonctions sont déployées ` +
        `(bunx convex dev --once).`
    );
    this.name = "ContentUnavailableError";
    this.cause = cause;
  }
}

async function run<Query extends FunctionReference<"query", "public">>(
  reference: Query,
  args: FunctionArgs<Query>,
  label: string
): Promise<FunctionReturnType<Query>> {
  if (!url) {
    throw new ContentUnavailableError(
      label,
      new Error("NEXT_PUBLIC_CONVEX_URL absent")
    );
  }
  try {
    // Un client par appel : `ConvexHttpClient` est un simple enrobage de
    // `fetch`, sans connexion persistante à réutiliser.
    const client = new ConvexHttpClient(url);
    try {
      return await client.query(reference, args);
    } catch (cause) {
      // convex deploy --cmd can build Next against the preceding API.
      // Only retry a rejected optional field, never an outage or auth error.
      if (
        (label !== "journal.homepage" && label !== "journal.article") ||
        !("includeAssets" in args) ||
        !/(extra field|unexpected property)[^\n]*includeAssets/i.test(
          String(cause)
        )
      )
        throw cause;
      const legacy = { ...args };
      delete legacy.includeAssets;
      return await client.query(reference, legacy);
    }
  } catch (error) {
    throw new ContentUnavailableError(label, error);
  }
}

/* ------------------------------------------------------------------ médias */

/** Bind photos to the actual query results, including cached ISR and share routes.
 * An unrelated render must never supply a missing or previously removed file. */
const readAssets = cache(async (slugsJson: string): Promise<MediaAsset[]> => {
  const assets = await run(
    api.library.publicAssets,
    { articleSlugs: JSON.parse(slugsJson) as string[] },
    "library.publicAssets"
  );
  return mapAssets(assets);
});

type Assets = FunctionReturnType<typeof api.library.publicAssets>;
function mapAssets(assets: Assets): MediaAsset[] {
  return assets.map(({ key, renditions, ...metadata }) => ({
    ...metadata,
    id: key,
    avif: [],
    // The fallback source set can mix WebP, JPEG and PNG. Only the local
    // manifest uses a type-specific <source>; uploads use the response MIME.
    webp: renditions.map(({ w, h, bytes }) => ({ w, h, bytes })),
    formats: Object.fromEntries(renditions.map((r) => [r.w, r.format])),
    urls: Object.fromEntries(renditions.map((r) => [`webp-${r.w}`, r.url])),
  }));
}

async function withMedia<T>(read: Promise<T>, inline?: Assets): Promise<T> {
  const result = await read;
  const records = new Set<Record<string, unknown>>();
  const slugs = new Set<string>();
  const visit = (value: unknown): void => {
    if (!value || typeof value !== "object") return;
    const record = value as Record<string, unknown>;
    if (
      typeof record.slug === "string" &&
      typeof record.categorySlug === "string"
    ) {
      records.add(record);
      slugs.add(record.slug);
      return;
    }
    Object.values(record).forEach(visit);
  };
  visit(result);
  const ordered = inline ? [] : [...slugs].sort();
  const mediaAssets = new Map<string, MediaAsset>();
  if (inline)
    for (const asset of mapAssets(inline)) mediaAssets.set(asset.id, asset);
  // Bound the file-storage reads even on pages with several galleries.
  for (let offset = 0; offset < ordered.length; offset += 20) {
    const page = await readAssets(
      JSON.stringify(ordered.slice(offset, offset + 20))
    );
    for (const asset of page) mediaAssets.set(asset.id, asset);
  }
  for (const article of records) article.mediaAssets = mediaAssets;
  return result;
}

/* ------------------------------------------------------------------ lecture */

export const getNavigation = cache(() =>
  run(api.journal.navigation, {}, "journal.navigation")
);

export const getFlashFeed = cache(async () => {
  try {
    return await run(
      api.settings.publicFlashFeed,
      {},
      "settings.publicFlashFeed"
    );
  } catch {
    // The Next build may still see the previous Convex deployment.
    const old = await getAnnouncement();
    return old ? [{ message: old.message, href: old.href }] : [];
  }
});

const getAnnouncement = cache(async () => {
  try {
    return await run(
      api.settings.publicAnnouncement,
      {},
      "settings.publicAnnouncement"
    );
  } catch {
    return null;
  }
});
export const getHomepage = cache(async () => {
  const { assets, ...home } = await run(
    api.journal.homepage,
    { includeAssets: true },
    "journal.homepage"
  );
  return withMedia(
    Promise.resolve({
      ...home,
      lead: withArticleSummaryEdition(home.lead),
      dossier: withArticleSummaryEdition(home.dossier),
      top: home.top.map(withArticleSummaryEdition),
      latest: home.latest.map(withArticleSummaryEdition),
      bySection: home.bySection.map((section) => ({
        ...section,
        articles: section.articles.map(withArticleSummaryEdition),
      })),
      espacePro: home.espacePro.map(withArticleSummaryEdition),
    }),
    assets
  );
});

export const getNewsEntries = cache(async () => {
  try {
    return await run(api.journal.newsEntries, {}, "journal.newsEntries");
  } catch (error) {
    if (
      !(error instanceof ContentUnavailableError) ||
      !/could not find public function[^\n]*journal:newsEntries/i.test(
        String(error.cause)
      )
    )
      throw error;
    const rows = await run(
      api.journal.latest,
      { limit: 100 },
      "journal.latest"
    );
    const now = Date.now();
    return rows.filter(
      (row) =>
        row.origin === "redaction" &&
        row.publishedAt >= now - 48 * 60 * 60 * 1000 &&
        row.publishedAt <= now
    );
  }
});

type SlugPage = FunctionReturnType<typeof api.journal.publishedSlugPage>;

const readArticleEdition = cache((slug: string) =>
  run(api.journal.article, { slug }, "journal.article").then(withArticleEdition)
);

/**
 * Every published slug, newest first — the sitemap. Read 200 at a time: one
 * call over the whole archive would reach the 16 Mio a Convex query may read.
 */
export const getPublishedSlugs = cache(async () => {
  const slugs: SlugPage["page"] = [];
  let cursor: string | null = null;
  for (;;) {
    const result: SlugPage = await run(
      api.journal.publishedSlugPage,
      { cursor, numItems: 200 },
      "journal.publishedSlugPage"
    );
    slugs.push(...result.page);
    if (result.isDone) break;
    cursor = result.continueCursor;
  }
  return Promise.all(
    slugs.map(async (item) => {
      if (item.hasEnglish || !hasBundledEditorialEdition(item.slug))
        return item;
      const article = await readArticleEdition(item.slug);
      return article?.english ? { ...item, hasEnglish: true as const } : item;
    })
  );
});

/** The newest published slugs — what the build prerenders. */
export const getRecentSlugs = cache(async (count: number) => {
  const result = await run(
    api.journal.publishedSlugPage,
    { cursor: null, numItems: count },
    "journal.publishedSlugPage"
  );
  return result.page;
});

export const getLatest = cache((limit: number) =>
  withMedia(
    run(api.journal.latest, { limit }, "journal.latest").then((rows) =>
      rows.map(withArticleSummaryEdition)
    )
  )
);

export const getSectionPage = cache(
  (
    categorySlug: string,
    subCategorySlug: string | undefined,
    page: number,
    perPage: number,
    order: "recent" | "ancien"
  ) =>
    withMedia(
      run(
        api.journal.bySection,
        { categorySlug, subCategorySlug, page, perPage, order },
        "journal.bySection"
      ).then((section) => ({
        ...section,
        items: section.items.map(withArticleSummaryEdition),
      }))
    )
);

export const getSectionCounts = cache(() =>
  run(api.journal.sectionCounts, {}, "journal.sectionCounts")
);

export const getArticle = cache(async (slug: string) => {
  const row = await run(
    api.journal.article,
    { slug, includeAssets: true },
    "journal.article"
  );
  if (!row) return null;
  const { assets, ...article } = row;
  return withMedia(Promise.resolve(withArticleEdition(article)), assets);
});

export const getRelated = cache((slug: string, limit: number) =>
  withMedia(
    run(api.journal.related, { slug, limit }, "journal.related").then((rows) =>
      rows.map(withArticleSummaryEdition)
    )
  )
);

export const getAuthor = cache((slug: string) =>
  withMedia(
    run(api.journal.authorBySlug, { slug }, "journal.authorBySlug").then(
      (result) =>
        result && {
          ...result,
          author: withAuthorEdition(result.author),
          articles: result.articles.map(withArticleSummaryEdition),
        }
    )
  )
);

export const getAuthors = cache(() =>
  run(api.journal.authors, {}, "journal.authors").then((authors) =>
    authors.map(withAuthorEdition)
  )
);

export const getDocuments = cache(() =>
  run(api.journal.documents, {}, "journal.documents")
);

export async function searchArticles(
  term: string,
  categorySlug: string | undefined,
  limit: number,
  locale: LocaleChoice = "fr"
) {
  const args = { term, categorySlug, limit };
  const search = async () => {
    if (locale === "fr") return run(api.journal.search, args, "journal.search");
    try {
      return await run(
        api.journal.search,
        { ...args, locale },
        "journal.search"
      );
    } catch (error) {
      // The web edition can be deployed before the optional Convex index.
      if (
        !(error instanceof ContentUnavailableError) ||
        !/(extra field|unexpected property)[^\n]*locale/i.test(
          String(error.cause)
        )
      )
        throw error;
      return run(api.journal.search, args, "journal.search");
    }
  };

  return withMedia(
    (async () => {
      const matches = await search();
      if (locale === "fr" || term.trim().length < 2)
        return matches.map(withArticleSummaryEdition);
      const found = new Map(
        matches.map((article) => [
          article.slug,
          withArticleSummaryEdition(article),
        ])
      );
      const missing = bundledEnglishSearch(term)
        .filter((slug) => !found.has(slug))
        .slice(0, limit);
      const bundled = await Promise.all(
        missing.map((slug) =>
          run(api.journal.article, { slug }, "journal.article")
        )
      );
      for (const article of bundled) {
        if (
          article &&
          (!categorySlug || article.categorySlug === categorySlug) &&
          bundledArticleEnglish(article)
        )
          found.set(article.slug, withArticleSummaryEdition(article));
      }
      return [...found.values()].slice(0, limit);
    })()
  );
}

/* ------------------------------------------------------------------ écriture */

/** Mutations are only ever called from server actions and route handlers. */
export async function runMutation<
  Mutation extends FunctionReference<"mutation", "public">,
>(
  reference: Mutation,
  args: FunctionArgs<Mutation>,
  label: string
): Promise<FunctionReturnType<Mutation>> {
  if (!url) throw new ContentUnavailableError(label, new Error("URL absente"));
  try {
    return await new ConvexHttpClient(url).mutation(reference, args);
  } catch (error) {
    throw new ContentUnavailableError(label, error);
  }
}
