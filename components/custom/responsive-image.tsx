import { EditorialPicture } from "./editorial-picture";
import ReactDOM from "react-dom";
import {
  fallbackVariant,
  srcSet,
  srcSetCapped,
  variantUrl,
  type MediaAsset,
} from "@/lib/media-core";
import { cx } from "@/lib/cx";

type ResponsiveImageProps = {
  media: MediaAsset;
  /** Art-directed phone poster; one picture/source choice, never a second image. */
  mobileMedia?: MediaAsset;
  mobileSizes?: string;
  mobileMaxWidth?: number;
  /** `sizes` attribute — use a preset from `SIZES`. */
  sizes: string;
  /** Overrides the manifest's alternative text. Never omit both. */
  alt?: string;
  /**
   * The one picture per page that is above the fold. Rendered eagerly at high
   * priority.
   */
  priority?: boolean;
  /** Editorial photos keep every resolution and recover from failed requests. */
  editorial?: boolean;
  /** Keep the original framing, including portrait photos and posters. */
  natural?: boolean;
  /** Tailwind classes for the <img> itself (object-fit, rounding…). */
  className?: string;
  /** Tailwind classes for the wrapper that holds the aspect ratio. */
  wrapperClassName?: string;
  /** Caps the full rendition; useful for thumbnails in a narrow column. */
  maxWidth?: number;
};

/** One picture, responsive candidates and a reserved box to prevent layout shifts. */
export function ResponsiveImage({
  media,
  mobileMedia,
  mobileSizes = "92vw",
  mobileMaxWidth = 640,
  sizes,
  alt,
  priority = false,
  editorial = false,
  natural = false,
  className,
  wrapperClassName,
  maxWidth,
}: ResponsiveImageProps) {
  const fallback = fallbackVariant(media, maxWidth ?? media.width);
  if (!fallback) return null;
  const description = alt ?? media.alt;
  const avif = maxWidth
    ? srcSetCapped(media, "avif", maxWidth)
    : srcSet(media, "avif");
  const webp = maxWidth
    ? srcSetCapped(media, "webp", maxWidth)
    : srcSet(media, "webp");
  const mobileAvif = mobileMedia
    ? srcSetCapped(mobileMedia, "avif", mobileMaxWidth)
    : "";
  const mobileWebp = mobileMedia
    ? srcSetCapped(mobileMedia, "webp", mobileMaxWidth)
    : "";

  if (priority && !mobileMedia) {
    // Hisse un <link rel="preload"> dans le <head>. Sans lui, l'analyseur de
    // préchargement ne découvre l'image de une qu'après la feuille de style :
    // 593 ms de retard au démarrage, mesurés par Lighthouse. Une image
    // envoyée depuis la médiathèque n'a pas d'AVIF : on précharge son WebP.
    const preloadFormat = avif !== "" ? "avif" : "webp";
    ReactDOM.preload(variantUrl(media, fallback.w, preloadFormat), {
      as: "image",
      imageSrcSet: avif !== "" ? avif : webp,
      imageSizes: sizes,
      fetchPriority: "high",
      type: media.urls ? undefined : `image/${preloadFormat}`,
    });
  }

  return (
    <span
      className={cx(
        "lc-media",
        natural && "lc-media--natural",
        wrapperClassName
      )}
      style={
        natural
          ? { aspectRatio: `${fallback.w} / ${fallback.h}` }
          : { backgroundColor: media.color }
      }
    >
      {editorial ? (
        <EditorialPicture
          key={variantUrl(media, fallback.w, "webp")}
          avif={avif}
          srcSet={webp}
          sizes={sizes}
          src={variantUrl(media, fallback.w, "webp")}
          alt={description}
          width={fallback.w}
          height={fallback.h}
          loading={priority ? "eager" : "lazy"}
          fetchPriority={priority ? "high" : undefined}
          className={cx(
            "block h-full w-full",
            natural ? "object-contain" : "object-cover",
            className
          )}
        />
      ) : (
        <picture>
          {mobileAvif !== "" && (
            <source
              media="(max-width: 1023px)"
              type="image/avif"
              srcSet={mobileAvif}
              sizes={mobileSizes}
            />
          )}
          {mobileWebp !== "" && (
            <source
              media="(max-width: 1023px)"
              type={mobileMedia?.urls ? undefined : "image/webp"}
              srcSet={mobileWebp}
              sizes={mobileSizes}
            />
          )}
          {avif !== "" && (
            <source type="image/avif" srcSet={avif} sizes={sizes} />
          )}
          <source
            type={media.urls ? undefined : "image/webp"}
            srcSet={webp}
            sizes={sizes}
          />
          <img
            src={variantUrl(media, fallback.w, "webp")}
            alt={description}
            width={fallback.w}
            height={fallback.h}
            loading={priority ? "eager" : "lazy"}
            // `fetchPriority` n'est honoré que sur une image non différée.
            fetchPriority={priority ? "high" : undefined}
            // Toujours `async`, y compris pour l'image de une : `sync` impose
            // un décodage AVIF avant la présentation de l'image, et sur un
            // processeur bridé cela coûtait deux secondes de retard au rendu
            // — 60 % du LCP mesuré par Lighthouse.
            decoding="async"
            // `object-cover` par défaut ; un appelant qui précise son propre
            // ajustement (l'emplacement publicitaire : `object-contain`) le
            // remplace, sans moteur de fusion de classes côté lecteur.
            className={cx(
              "block h-full w-full",
              /\bobject-(contain|fill|none|scale-down)\b/.test(className ?? "")
                ? undefined
                : "object-cover",
              className
            )}
          />
        </picture>
      )}
    </span>
  );
}
