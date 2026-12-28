"use client";

import { useCallback, useState } from "react";
import { LocalizedText } from "@/components/custom/localized-text";

/** A failed request inside <picture> does not make the browser try another
 * candidate. Keep the responsive selection until it fails, then try each
 * remaining file once, starting with the largest fallback. */
export function EditorialPicture({
  avif,
  srcSet,
  sizes,
  src,
  ...props
}: {
  avif: string;
  srcSet: string;
  sizes: string;
  src: string;
  width: number;
  height: number;
  alt: string;
  className: string;
  loading: "eager" | "lazy";
  fetchPriority?: "high";
}) {
  const [unavailable, setUnavailable] = useState<string[]>([]);
  const failedRequest = useCallback(
    (image: HTMLImageElement) => {
      const absolute = image.currentSrc || image.src;
      const failed =
        srcSet
          .split(", ")
          .map((entry) => entry.split(" ")[0])
          .find((url) => new URL(url, image.baseURI).href === absolute) ??
        absolute;
      setUnavailable((previous) =>
        previous.includes(failed) ? previous : [...previous, failed]
      );
    },
    [srcSet]
  );
  // The initial request may have failed before React attached the handler.
  const checkInitial = useCallback(
    (image: HTMLImageElement | null) => {
      if (image?.complete && !image.naturalWidth && image.currentSrc)
        failedRequest(image);
    },
    [failedRequest]
  );
  const retry = unavailable.length > 0;
  const next = retry
    ? srcSet
        .split(", ")
        .reverse()
        .map((entry) => entry.split(" ")[0])
        .find((url) => !unavailable.includes(url))
    : src;

  if (!next) {
    return (
      <span
        className="flex h-full items-center justify-center bg-surface-muted p-2 text-center text-sm text-muted-foreground"
        role="img"
        aria-label={props.alt || undefined}
      >
        <LocalizedText fr="Photo indisponible" en="Photo unavailable" />
      </span>
    );
  }
  return (
    <picture data-editorial="true">
      {avif && !retry && (
        <source type="image/avif" srcSet={avif} sizes={sizes} />
      )}
      <img
        {...props}
        alt={props.alt}
        decoding="async"
        sizes={retry ? undefined : sizes}
        srcSet={retry ? undefined : srcSet}
        src={next}
        ref={checkInitial}
        onError={(event) => failedRequest(event.currentTarget)}
      />
    </picture>
  );
}
