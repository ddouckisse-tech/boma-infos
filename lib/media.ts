import { MEDIA } from "@/convex/mediaManifest";
import { AD_DEMO_MEDIA } from "@/convex/adDemoManifest";
import type { MediaAsset } from "@/lib/media-core";

export * from "@/lib/media-core";

export type IllustratedArticle = {
  heroMediaKey?: string;
  otherMediaKeys?: readonly string[];
  mediaAssets?: ReadonlyMap<string, MediaAsset>;
};

/** Never share signed URLs or mutable captions between requests. */
export function getMediaAsset(
  key: string | undefined,
  article?: IllustratedArticle
): MediaAsset | undefined {
  if (!key) return undefined;
  const uploaded = article?.mediaAssets?.get(key);
  if (uploaded) return uploaded;
  if (Object.hasOwn(MEDIA, key)) return MEDIA[key];
  if (Object.hasOwn(AD_DEMO_MEDIA, key)) return AD_DEMO_MEDIA[key];
}

export function coverFor(article: IllustratedArticle) {
  for (const key of [article.heroMediaKey, ...(article.otherMediaKeys ?? [])]) {
    const media = getMediaAsset(key, article);
    if (media) return media;
  }
}
