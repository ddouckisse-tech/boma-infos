"use client";

import { ArticleResources } from "./article-resources";
import { useMemo, useState } from "react";
import { useQueries } from "convex/react";
import { api } from "@/convex/_generated/api";
import type { Block } from "@/convex/model/content";
import { ArticleBody, ArticlePhoto } from "@/components/custom/article-body";
import { ActionButton } from "@/components/custom/action-button";
import {
  galleryKeys,
  photoKeys,
} from "@/components/custom/article-publication";
import { CloseButton } from "@/components/custom/close-button";
import { KeyPoints } from "@/components/custom/key-points";
import type { PickedMedia } from "@/components/custom/media-picker";
import { Modal } from "@/components/custom/modal";
import { PartnerTag } from "@/components/custom/partner-tag";
import { ResponsiveImage } from "@/components/custom/responsive-image";
import { getMediaAsset, type MediaAsset } from "@/lib/media";

export function ArticlePreview({
  open,
  onClose,
  article,
  confirmation,
}: {
  open: boolean;
  onClose: () => void;
  article: PreviewArticle;
  confirmation?: Confirmation;
}) {
  return (
    <Modal
      open={open}
      onClose={onClose}
      label="Aperçu avant publication"
      variant="panel"
      className="lc-article-preview"
    >
      <header className="flex shrink-0 items-center justify-between gap-3 border-b border-border px-4 py-2 sm:px-6">
        <h2 className="type-body font-semibold">Aperçu avant publication</h2>
        <CloseButton onClick={onClose} />
      </header>
      {open && (
        <PreviewContent
          article={article}
          confirmation={confirmation}
          onClose={onClose}
        />
      )}
    </Modal>
  );
}

type PreviewArticle = {
  title: string;
  dek: string;
  body: readonly Block[];
  resources?: import("@/convex/model/content").ArticleResource[];
  keyPoints: readonly string[];
  heroMediaKey: string;
  galleryMediaKeys: readonly string[];
  category?: string;
  author?: string;
  isPartner: boolean;
};

type Confirmation = {
  label: string;
  busy: boolean;
  offline?: boolean;
  onConfirm: () => void;
};

export function usePreviewPhotos(
  article: Pick<PreviewArticle, "heroMediaKey" | "body" | "galleryMediaKeys">
) {
  const { heroMediaKey, body, galleryMediaKeys } = article;
  // Convex compares the request object by identity. Recreating it on every
  // render restarts the subscription, even when there are no uploads.
  const { keys, requests } = useMemo(() => {
    const keys = photoKeys({ heroMediaKey, body, galleryMediaKeys });
    const storedKeys = keys.filter((key) => !getMediaAsset(key));
    const requests: Record<
      string,
      { query: typeof api.library.byKeys; args: { keys: string[] } }
    > = {};
    for (let i = 0; i < storedKeys.length; i += 50) {
      requests[i] = {
        query: api.library.byKeys,
        args: { keys: storedKeys.slice(i, i + 50) },
      };
    }
    return { keys, requests };
  }, [heroMediaKey, body, galleryMediaKeys]);
  const results = useQueries(requests);
  const loading = Object.keys(requests).some(
    (key) => results[key] === undefined
  );
  return { keys, results, loading };
}

function PreviewContent({
  article,
  confirmation,
  onClose,
}: {
  article: PreviewArticle;
  confirmation?: Confirmation;
  onClose: () => void;
}) {
  const [unavailable, setUnavailable] = useState<readonly string[]>([]);
  const { keys, results, loading } = usePreviewPhotos(article);
  const assets = new Map<string, MediaAsset>();
  let thumbnailOnly = false;
  for (const result of Object.values(results)) {
    if (!Array.isArray(result)) continue;
    for (const item of result as PickedMedia[]) {
      const url = [item.previewUrl, item.thumbUrl].find(
        (candidate) => candidate && !unavailable.includes(candidate)
      );
      if (!url) continue;
      const original = url === item.previewUrl;
      if (!original) thumbnailOnly = true;
      const variant = (original ? item.variants.at(-1) : item.variants[0]) ?? {
        w: item.width,
        h: item.height,
        bytes: 0,
      };
      assets.set(item.key, {
        id: item.key,
        alt: item.alt,
        caption: item.caption ?? "",
        credit: item.credit ?? "",
        license: "",
        source: "",
        color: item.color,
        width: item.width,
        height: item.height,
        avif: [],
        webp: [variant],
        urls: { [`webp-${variant.w}`]: url },
      });
    }
  }
  const mediaFor = (key: string) => assets.get(key) ?? getMediaAsset(key);
  const gallery = galleryKeys(article).flatMap((key) => mediaFor(key) ?? []);
  const cover = mediaFor(article.heroMediaKey) ?? gallery[0];
  const remainingPhotos = gallery.filter((photo) => photo.id !== cover?.id);
  const missing = keys.filter((key) => !mediaFor(key));

  return (
    <>
      <div
        className="min-h-0 overflow-y-auto overscroll-contain"
        onErrorCapture={(event) => {
          if (!(event.target instanceof HTMLImageElement)) return;
          const url = event.target.currentSrc || event.target.src;
          setUnavailable((previous) =>
            previous.includes(url) ? previous : [...previous, url]
          );
        }}
      >
        {loading ? (
          <p
            role="status"
            className="px-4 pt-3 type-small text-muted-foreground"
          >
            Chargement des photos…
          </p>
        ) : (
          missing.length > 0 && (
            <p
              role="alert"
              className="bg-warning-token/10 px-4 py-3 type-small"
            >
              {missing.includes(article.heroMediaKey)
                ? "Photo de couverture indisponible."
                : "Une photo est indisponible."}{" "}
              Vérifiez la sélection dans la médiathèque.
            </p>
          )
        )}
        {thumbnailOnly && (
          <p role="status" className="bg-warning-token/10 px-4 py-3 type-small">
            Une photo ne s’affiche qu’en miniature. Vérifiez le fichier avant de
            publier.
          </p>
        )}
        <article className="journal-main news-article">
          <div className="px-4 py-6 sm:px-8">
            <div className="news-article__intro">
              {(article.category || article.isPartner) && (
                <div className="mb-2 flex flex-wrap items-center gap-2 type-small font-semibold text-accent">
                  {article.category}
                  {article.isPartner && <PartnerTag size="small" />}
                </div>
              )}
              <h3 className="news-article__title font-display text-balance">
                {article.title || "Sans titre"}
              </h3>
              {article.dek && (
                <p className="news-article__dek text-muted-foreground">
                  {article.dek}
                </p>
              )}
              {article.author && (
                <p className="mt-4 border-t border-border pt-3 type-small text-muted-foreground">
                  Par {article.author}
                </p>
              )}
            </div>
            {cover && (
              <figure className="mt-5">
                <ResponsiveImage
                  media={cover}
                  sizes="(min-width: 768px) 760px, 100vw"
                  natural
                  editorial
                  wrapperClassName="news-article__photo"
                />
                {(cover.caption || cover.credit) && (
                  <figcaption className="mt-2 max-w-reading type-small text-muted-foreground">
                    {cover.caption}
                    {cover.credit && (
                      <span>
                        {cover.caption ? " " : ""}({cover.credit}
                        {cover.license ? `, ${cover.license}` : ""})
                      </span>
                    )}
                  </figcaption>
                )}
              </figure>
            )}
          </div>
          <div className="news-article__reading mx-auto px-4 pb-6 sm:px-8 sm:pb-8">
            {article.keyPoints.length > 0 && (
              <KeyPoints points={article.keyPoints} className="mb-6" />
            )}
            <ArticleBody blocks={article.body} mediaFor={mediaFor} />
            {remainingPhotos.length > 0 && (
              <section
                aria-label="Galerie photos"
                className="mt-10 border-t border-border pt-5"
              >
                <h3 className="font-display type-h2">En images</h3>
                {remainingPhotos.map((photo) => (
                  <ArticlePhoto key={photo.id} media={photo} />
                ))}
              </section>
            )}
          </div>
          <ArticleResources items={article.resources} />
        </article>
      </div>
      {confirmation && (
        <footer className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-border bg-background px-4 py-3 sm:px-6">
          <ActionButton
            type="button"
            variant="outline"
            onClick={onClose}
            disabled={confirmation.busy}
          >
            Modifier
          </ActionButton>
          <ActionButton
            type="button"
            disabled={
              confirmation.offline ||
              confirmation.busy ||
              loading ||
              missing.length > 0
            }
            onClick={confirmation.onConfirm}
          >
            {confirmation.offline
              ? "Reconnexion…"
              : confirmation.busy
                ? "Enregistrement…"
                : confirmation.label}
          </ActionButton>
        </footer>
      )}
    </>
  );
}
