"use client";

import { useRef, useState } from "react";
import { useMutation, usePaginatedQuery, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { Check, ImageOff, ImagePlus, Images, X } from "lucide-react";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { ActionButton } from "@/components/custom/action-button";
import { TextField } from "@/components/custom/form-field";
import { MediaUploader, PHOTO_TYPES } from "@/components/custom/media-uploader";
import { Modal } from "@/components/custom/modal";
import { getMediaAsset, mediaUrl } from "@/lib/media";
import { humanError } from "@/lib/private";
import { useDebouncedValue } from "@/lib/use-debounced-value";
import { cn } from "@/lib/utils";

/** A picture as `library.byKeys` and `library.pick` describe it. */
export type PickedMedia = FunctionReturnType<typeof api.library.byKeys>[number];

// Only the packaged library has AVIF variants. Never derive a local URL
// from an uploaded file's key, even if all its stored renditions are gone.
function packagedPhoto(item: PickedMedia) {
  if (!item.thumbUrl && item.variants.some((v) => v.format === "avif"))
    return getMediaAsset(item.key);
}

/** Prefer the full photograph when editing. Keep the grid page light and
 * retry just the missing photo if its thumbnail no longer loads. */
export function MediaThumbnail({
  item,
  preview = false,
  className,
}: {
  item: PickedMedia;
  preview?: boolean;
  className?: string;
}) {
  const [unavailable, setUnavailable] = useState<string[]>([]);
  const local = packagedPhoto(item);
  const small = local?.webp[0]?.w;
  const large = local?.webp.at(-1)?.w;
  const thumbnail =
    item.thumbUrl ?? (small && mediaUrl(item.key, small, "webp"));
  const full = item.previewUrl ?? (large && mediaUrl(item.key, large, "webp"));
  const retryNeeded =
    !full && item.thumbUrl && unavailable.includes(item.thumbUrl);
  const retry = useQuery(
    api.library.previewUrl,
    retryNeeded ? { key: item.key } : "skip"
  );
  const src = [preview && full, thumbnail, full, retry].find(
    (url) => url && !unavailable.includes(url)
  );
  return (
    <span
      className={cn(
        "flex aspect-video w-full items-center justify-center overflow-hidden bg-surface-muted",
        className
      )}
    >
      {src ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={src}
          alt={preview ? item.alt : ""}
          width={item.width}
          height={item.height}
          loading={preview ? "eager" : "lazy"}
          className="h-full w-full object-contain"
          onError={() => setUnavailable((previous) => [...previous, src])}
        />
      ) : (
        <span className="grid justify-items-center gap-1 text-center type-small text-muted-foreground">
          <ImageOff className="size-4" aria-hidden="true" />
          {retryNeeded && retry === undefined
            ? "Chargement…"
            : "Photo indisponible"}
        </span>
      )}
    </span>
  );
}

function ImportButton({ onFile }: { onFile: (file: File) => void }) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <input
        type="file"
        hidden
        ref={input}
        accept={PHOTO_TYPES}
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file) onFile(file);
        }}
      />
      <ActionButton
        type="button"
        onClick={() => input.current?.click()}
        aria-haspopup="dialog"
      >
        <ImagePlus aria-hidden="true" className="size-4" />
        Importer
      </ActionButton>
    </>
  );
}

function MissingAlt({ item }: { item: PickedMedia }) {
  const [alt, setAlt] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const update = useMutation(api.library.update);

  async function save() {
    if (!item._id || !alt.trim() || saving) return;
    setSaving(true);
    setError("");
    try {
      await update({
        id: item._id,
        alt: alt.trim(),
        caption: item.caption ?? "",
        credit: item.credit ?? "",
      });
    } catch (cause) {
      setError(humanError(cause));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="grid gap-2">
      <TextField
        label="Texte alternatif manquant"
        hint="Cette description sera enregistrée dans la médiathèque pour tous les articles qui utilisent la photo."
        value={alt}
        disabled={saving}
        error={error}
        onChange={(event) => setAlt(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            void save();
          }
        }}
      />
      <ActionButton
        type="button"
        variant="outline"
        className="justify-self-start"
        disabled={saving || !alt.trim()}
        onClick={() => void save()}
      >
        {saving ? "Enregistrement…" : "Enregistrer la description"}
      </ActionButton>
    </div>
  );
}

/** Thumbnails per page of the chooser: two, three or four columns. */
const PICKER_PAGE = 24;

/**
 * The picture behind a key, looked up on its own (`library.byKeys`, index
 * `by_key`) rather than found in a list of the whole library: `undefined`
 * while loading, `null` when there is no key or no such picture.
 */
export function useMediaByKey(key: string): PickedMedia | null | undefined {
  const found = useQuery(api.library.byKeys, key ? { keys: [key] } : "skip");
  if (!key) return null;
  if (found === undefined) return undefined;
  return found[0] ?? null;
}

/**
 * Picture chooser — replaces the `<select>` of keys the editor used to show.
 *
 * A picture is chosen by looking at it: the control shows the current one
 * (or says there is none) and opens a grid of thumbnails, searchable, with
 * the uploader at hand so a missing picture is added without leaving the
 * article. The value stays the media key, which is what the article stores.
 *
 * Since 19/09/2026 the chooser asks the server for what it shows — one page
 * of thumbnails at a time, searched there — and looks the current picture
 * up by its key. It used to receive the whole library from the editor,
 * which stopped working once the WordPress archive filled it.
 */
export function MediaPicker({
  label,
  value,
  onChange,
  allowNone = true,
  onUploaded,
  className,
}: {
  label: string;
  value: string;
  onChange: (key: string) => void;
  allowNone?: boolean;
  /** Called once a picture has been added from the chooser. */
  onUploaded?: (id: Id<"media">, key: string) => void;
  className?: string;
}) {
  const [panel, setPanel] = useState<File | "library" | null>(null);
  const current = useMediaByKey(value);
  const close = () => setPanel(null);
  const choose = (key: string) => {
    onChange(key);
    close();
  };

  return (
    <div className={cn("grid min-w-0 gap-2", className)}>
      <p className="type-small font-medium">{label}</p>
      <div className="grid min-w-0 gap-3 rounded-lg border border-border bg-background p-3">
        {current ? (
          <div className="flex items-center gap-3">
            <MediaThumbnail
              item={current}
              preview
              className="w-1/3 max-w-48 shrink-0 rounded-md"
            />
            <div className="grid min-w-0 gap-1 type-small">
              <p className="line-clamp-2 font-medium wrap-anywhere">
                {current.alt || current.key}
              </p>
              <p className="text-muted-foreground">
                {current.width} × {current.height} px
              </p>
            </div>
          </div>
        ) : (
          value && (
            <p role="status" className="type-small text-muted-foreground">
              {current === undefined
                ? "Chargement…"
                : "Image introuvable. Choisissez une autre photo."}
            </p>
          )
        )}
        {current?._id && !current.alt.trim() && (
          <MissingAlt key={current._id} item={current} />
        )}
        <div className="flex flex-wrap items-center gap-2">
          <ImportButton onFile={setPanel} />
          <ActionButton
            type="button"
            variant="outline"
            onClick={() => setPanel("library")}
            aria-haspopup="dialog"
          >
            <Images aria-hidden="true" className="size-4" />
            Médiathèque
          </ActionButton>
          {value && allowNone && (
            <ActionButton
              type="button"
              variant="ghost"
              onClick={() => choose("")}
            >
              Retirer
            </ActionButton>
          )}
        </div>
      </div>
      <Modal
        open={panel !== null}
        onClose={close}
        label={label}
        variant="panel"
        className="lc-auth"
      >
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-border py-2 ps-5 pe-3">
          <h2 className="font-display type-h3">{label}</h2>
          <button
            type="button"
            onClick={close}
            aria-label="Fermer"
            className="inline-flex size-11 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-surface-muted hover:text-foreground"
          >
            <X aria-hidden="true" className="size-5" />
          </button>
        </div>
        {panel && (
          <div
            className="lc-auth-body p-4 sm:p-5"
            onKeyDown={(event) => {
              // This picker can live inside a campaign form. Do not submit
              // that form when pressing Enter in one of the dialog fields.
              if (
                event.key === "Enter" &&
                event.target instanceof HTMLInputElement
              )
                event.preventDefault();
            }}
          >
            {panel === "library" ? (
              <PickerBody value={value} onChoose={choose} onFile={setPanel} />
            ) : (
              <MediaUploader
                initialFile={panel}
                onUploaded={(id, key) => {
                  onUploaded?.(id, key);
                  choose(key);
                }}
              />
            )}
          </div>
        )}
      </Modal>
    </div>
  );
}

function PickerBody({
  value,
  onChoose,
  onFile,
}: {
  value: string;
  onChoose: (key: string) => void;
  onFile: (file: File) => void;
}) {
  const [term, setTerm] = useState("");
  const search = useDebouncedValue(term.trim());
  const { results, status, loadMore } = usePaginatedQuery(
    api.library.pick,
    { term: search || undefined },
    { initialNumItems: PICKER_PAGE }
  );

  return (
    <div className="grid min-w-0 gap-4">
      <div className="flex flex-wrap items-center gap-2">
        <input
          type="search"
          value={term}
          onChange={(event) => setTerm(event.target.value)}
          placeholder="Rechercher une image…"
          aria-label="Rechercher une image"
          className="h-11 min-w-0 flex-1 basis-44 rounded-lg border border-input bg-background px-3 type-body text-foreground outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
        />
        <ImportButton onFile={onFile} />
      </div>

      {status === "LoadingFirstPage" ? (
        <p className="type-small text-muted-foreground" role="status">
          Chargement des images…
        </p>
      ) : results.length === 0 ? (
        <p className="type-small text-muted-foreground">
          {search
            ? `Aucune image ne correspond à « ${search} ».`
            : "La médiathèque est vide."}
        </p>
      ) : (
        <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3 md:grid-cols-4">
          {results.map((item) => {
            const selected = item.key === value;
            const missing =
              !item.thumbUrl && !item.previewUrl && !packagedPhoto(item);
            return (
              <li key={item.key}>
                <button
                  type="button"
                  disabled={missing}
                  onClick={() => onChoose(item.key)}
                  aria-pressed={selected}
                  className={cn(
                    "group relative block w-full overflow-hidden rounded-md border text-start transition-colors disabled:cursor-not-allowed disabled:opacity-70",
                    selected
                      ? "border-accent ring-2 ring-accent/40"
                      : "border-border hover:border-foreground/40"
                  )}
                >
                  <MediaThumbnail item={item} />
                  <span className="block truncate px-2 py-1.5 type-small">
                    {item.alt || (
                      <span className="text-warning-token">
                        Sans texte alternatif
                      </span>
                    )}
                  </span>
                  <span className="block px-2 pb-2 text-xs text-muted-foreground">
                    {item.width} × {item.height} px
                  </span>
                  {selected && (
                    <span className="absolute top-1.5 right-1.5 inline-flex size-6 items-center justify-center rounded-full bg-accent text-accent-foreground">
                      <Check aria-hidden="true" className="size-4" />
                      <span className="sr-only">Sélectionnée</span>
                    </span>
                  )}
                </button>
              </li>
            );
          })}
        </ul>
      )}

      {(status === "CanLoadMore" || status === "LoadingMore") && (
        <ActionButton
          type="button"
          variant="outline"
          className="justify-self-center"
          disabled={status === "LoadingMore"}
          onClick={() => loadMore(PICKER_PAGE)}
        >
          {status === "LoadingMore" ? "Chargement…" : "Afficher plus d'images"}
        </ActionButton>
      )}
    </div>
  );
}
