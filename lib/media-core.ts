import type {
  MediaAsset as ManifestAsset,
  MediaVariant,
} from "../convex/mediaManifest";

/**
 * Pure image helpers — the half of `lib/media.ts` that a **client** component
 * may import.
 *
 * `lib/media.ts` also carries the static manifest (`MEDIA`, some 30 Ko of
 * source) and the lookup for each article’s uploads. The video poster
 * (`HeavyMedia`, a client component) and the `<picture>` it renders only
 * need the address arithmetic below; importing it from here keeps the
 * manifest out of the article's JavaScript, which the budget of CDC §5.4
 * counts to the kilobyte. Type-only imports from the manifest cost nothing.
 */

export type { MediaVariant };

/**
 * A picture the journal can render: a demo-library asset, or an upload whose
 * renditions live in Convex file storage and carry their own URL each.
 */
export type MediaAsset = ManifestAsset & {
  /** `"webp-640"` → signed URL. Only uploads have it. */
  readonly formats?: Readonly<Record<number, "webp" | "png" | "jpeg">>;
  readonly urls?: Readonly<Record<string, string>>;
};

export const mediaUrl = (key: string, width: number, format: "avif" | "webp") =>
  `/medias/${key}-${width}.${format}`;

/** Address of one rendition: the signed storage URL of an upload, else the static file. */
export const variantUrl = (
  asset: MediaAsset,
  width: number,
  format: "avif" | "webp"
): string =>
  asset.urls
    ? (asset.urls[`${format}-${width}`] ?? "")
    : mediaUrl(asset.id, width, format);

/** `srcset` string for one format, ordered by ascending width; empty when the format is absent. */
export function srcSet(asset: MediaAsset, format: "avif" | "webp"): string {
  const variants = format === "avif" ? asset.avif : asset.webp;
  return variants
    .filter((variant) => variantUrl(asset, variant.w, format))
    .map((variant) => `${variantUrl(asset, variant.w, format)} ${variant.w}w`)
    .join(", ");
}

/** Optional cap for non-editorial placements such as ad banners. */
export function srcSetCapped(
  asset: MediaAsset,
  format: "avif" | "webp",
  maxWidth: number
): string {
  const all = format === "avif" ? asset.avif : asset.webp;
  const variants = all.filter((variant) => variant.w <= maxWidth);
  const usable = variants.length > 0 ? variants : all.slice(0, 1);
  return usable
    .filter((variant) => variantUrl(asset, variant.w, format))
    .map((variant) => `${variantUrl(asset, variant.w, format)} ${variant.w}w`)
    .join(", ");
}

/** Largest rendition at or below `maxWidth` — the `src` fallback. */
export function fallbackVariant(
  asset: MediaAsset,
  maxWidth: number
): MediaVariant {
  const available = asset.webp.filter((variant) =>
    variantUrl(asset, variant.w, "webp")
  );
  return (
    available.filter((variant) => variant.w <= maxWidth).at(-1) ?? available[0]
  );
}

/**
 * `sizes` presets. Keeping them to a handful of named layouts means the
 * budget checker can resolve the same value the browser will, instead of
 * guessing (see `scripts/check-budget.ts`).
 */
export const SIZES = {
  /** Desktop journal: two thirds of the viewport plus a third of 1216px. */
  articleHero:
    "(min-width: 1280px) calc(66.67vw + 405px), (min-width: 1024px) calc(100vw - 21px), calc(100vw - 32px)",
  /** Two thirds of the front grid after the gap. */
  frontLead:
    "(min-width: 1280px) calc(44.45vw + 244px), (min-width: 1024px) 66vw, calc(100vw - 32px)",
  /** Image alongside the headline in a section or special report. */
  splitLead:
    "(min-width: 1280px) calc(37vw + 204px), (min-width: 768px) 55vw, calc(100vw - 32px)",
  /** Three-per-row card grid. */
  card: "auto, (min-width: 1024px) 420px, (min-width: 640px) 48vw, 96vw",
  /** Thumbnails beside short headlines. */
  thumb: "(min-width: 640px) 160px, 96px",
  /** Picture inside the reading column, itself capped at 39 rem. */
  inline: "(min-width: 1024px) 624px, 92vw",
} as const;

export type SizesPreset = keyof typeof SIZES;
