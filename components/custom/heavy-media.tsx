"use client";

import { useState } from "react";
import { Play } from "lucide-react";
import { ResponsiveImage } from "@/components/custom/responsive-image";
import { LocalizedText } from "@/components/custom/localized-text";
import { SIZES, type MediaAsset } from "@/lib/media-core";

/** Show the poster immediately and load the video on demand. */
export function HeavyMedia({
  title,
  poster,
  src,
  durationLabel,
}: {
  title: string;
  /**
   * The poster, resolved by the server parent (`ArticleBody`). Resolving it
   * here would drag the whole manifest into the article's JavaScript, and
   * an uploaded picture is only known to the server-side registry anyway
   * (`lib/media.ts`); the prop keeps the client render identical to the
   * server one.
   */
  poster?: MediaAsset;
  src: string;
  durationLabel?: string;
}) {
  const [playing, setPlaying] = useState(false);

  if (playing) {
    return (
      <figure className="not-prose">
        {/* La piste de sous-titres viendra de la rédaction au lot 3 ; la
            vidéo n'est jamais lue automatiquement. */}
        <video
          src={src}
          controls
          autoPlay
          preload="none"
          className="block w-full rounded-md bg-neutral-900"
          aria-label={title}
        />
        <figcaption className="mt-2 type-small text-muted-foreground">
          {title}
        </figcaption>
      </figure>
    );
  }

  return (
    <figure className="not-prose">
      <button
        type="button"
        onClick={() => setPlaying(true)}
        className="block w-full overflow-hidden rounded-md border border-border text-left"
      >
        {poster && (
          <ResponsiveImage
            editorial
            media={poster}
            alt=""
            sizes={SIZES.inline}
            wrapperClassName="aspect-[16/9]"
          />
        )}

        <span className="flex items-center gap-3 bg-background px-4 py-3">
          <span className="inline-flex size-11 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground">
            <Play aria-hidden="true" className="size-5" />
          </span>
          <span className="min-w-0">
            <span className="line-clamp-2 type-small font-semibold text-foreground">
              {title}
            </span>
            <span className="block type-small text-muted-foreground">
              <LocalizedText fr="Lire la vidéo" en="Play video" />
              {durationLabel ? ` — ${durationLabel}` : ""}
            </span>
          </span>
        </span>
      </button>
    </figure>
  );
}
