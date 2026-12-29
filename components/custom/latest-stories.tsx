import { ArticleCard } from "./article-card";
import { LocalizedText } from "./localized-text";
import { PageHeader } from "./page-header";
import { Container } from "./container";
import { getLatest } from "@/lib/content/server";
import { isDemoArticle } from "@/lib/content/demo";
import { coverFor } from "@/lib/media";
export async function LatestStories({ photos = false }: { photos?: boolean }) {
  const items = (await getLatest(18)).filter(
    (a) => !isDemoArticle(a.slug) && (!photos || coverFor(a))
  );
  return (
    <>
      <PageHeader
        title={
          photos ? (
            <LocalizedText fr="Le Gabon en images" en="Gabon in pictures" />
          ) : (
            <LocalizedText fr="En continu" en="Latest news" />
          )
        }
      />
      <Container className="py-6">
        {items.length ? (
          <ul
            className={
              photos
                ? "news-card-grid news-card-grid--listing"
                : "max-w-3xl divide-y divide-border"
            }
          >
            {items.map((article) => (
              <li key={article.slug}>
                <ArticleCard
                  headingLevel={2}
                  article={article}
                  variant={photos ? "card" : "compact"}
                />
              </li>
            ))}
          </ul>
        ) : (
          <LocalizedText
            fr="Aucune publication pour le moment."
            en="No stories yet."
          />
        )}
      </Container>
    </>
  );
}
