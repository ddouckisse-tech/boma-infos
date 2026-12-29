"use client";

import { useEffect, useRef, useState } from "react";
import { useMutation } from "convex/react";
import { CheckCircle2, ImagePlus, Loader2, TriangleAlert } from "lucide-react";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { ActionButton } from "@/components/custom/action-button";
import { TextField } from "@/components/custom/form-field";
import { decodePhoto, encodePhoto, uploadWidths } from "@/lib/prepare-upload";
import { IMAGE_SIZE_ERROR, MAX_IMAGE_BYTES } from "@/lib/image-limits";
import { humanError } from "@/lib/private";
import { cn } from "@/lib/utils";

const MAX_FILES = 12;
export const PHOTO_TYPES =
  "image/jpeg,image/png,image/webp,image/avif,image/heic,image/heif";

type Job = {
  name: string;
  state: "pending" | "encoding" | "uploading" | "done" | "failed";
  detail?: string;
};

/**
 * The library accepts a batch. From the article, prepare one photo, ask for
 * its alternative text, then attach it only after the upload is complete.
 */
export function MediaUploader({
  onUploaded,
  initialFile,
  autoOpen = false,
  className,
}: {
  onUploaded?: (id: Id<"media">, key: string, credit: string) => void;
  initialFile?: File;
  autoOpen?: boolean;
  className?: string;
}) {
  const generateUploadUrl = useMutation(api.library.generateUploadUrl);
  const createUploaded = useMutation(api.library.createUploaded);
  const input = useRef<HTMLInputElement | null>(null);
  const [jobs, setJobs] = useState<Job[]>([]);
  const [dragging, setDragging] = useState(false);
  const [credit, setCredit] = useState("");
  const [file, setFile] = useState(initialFile);
  const tooLarge = !!file && file.size > MAX_IMAGE_BYTES;
  const [alt, setAlt] = useState("");
  const [warning, setWarning] = useState("");
  const [size, setSize] = useState("");
  const preview = useRef<HTMLImageElement>(null);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  useEffect(() => {
    if (!file || file.size > MAX_IMAGE_BYTES || !preview.current) return;
    const url = URL.createObjectURL(file);
    preview.current.src = url;
    return () => URL.revokeObjectURL(url);
  }, [file]);

  const busy = jobs.some(
    (job) =>
      job.state === "pending" ||
      job.state === "encoding" ||
      job.state === "uploading"
  );

  const patch = (index: number, change: Partial<Job>) =>
    setJobs((current) =>
      current.map((job, i) => (i === index ? { ...job, ...change } : job))
    );

  const process = async (files: File[]) => {
    if (busy || files.length === 0) return;
    if (files.length > MAX_FILES) {
      setWarning(`Choisissez au maximum ${MAX_FILES} photos par envoi.`);
      return;
    }
    setWarning("");
    setJobs(files.map((item) => ({ name: item.name, state: "pending" })));

    let latest: { id: Id<"media">; key: string } | undefined;
    for (let index = 0; index < files.length && mounted.current; index += 1) {
      const photo = files[index];
      let bitmap: ImageBitmap | undefined;
      try {
        patch(index, { state: "encoding", detail: "Préparation…" });
        bitmap = await decodePhoto(photo);
        // Start with full size: if the device cannot encode it, stop before
        // any thumbnail is sent. The library stores versions in sorted order.
        const targets = uploadWidths(bitmap.width).reverse();
        const renditions = [];
        let previousWidth = Infinity;
        for (const [step, width] of targets.entries()) {
          if (width >= previousWidth) continue;
          const { blob, format, w, h } = await encodePhoto(
            bitmap,
            width,
            photo.type
          );
          previousWidth = w;
          patch(index, {
            state: "uploading",
            detail: `Envoi ${step + 1} sur ${targets.length}…`,
          });
          const url = await generateUploadUrl({});
          const response = await fetch(url, {
            method: "POST",
            headers: { "Content-Type": blob.type },
            body: blob,
          });
          if (!response.ok)
            throw new Error(
              "Échec du transfert. Vérifiez votre connexion, puis réessayez."
            );
          const { storageId } = (await response.json()) as {
            storageId: Id<"_storage">;
          };
          renditions.push({ format, w, h, bytes: blob.size, storageId });
        }
        latest = await createUploaded({
          key: keyFrom(photo.name),
          alt: alt.trim(),
          caption: "",
          credit: credit.trim(),
          width: renditions[0].w,
          height: renditions[0].h,
          color: dominantColor(bitmap),
          renditions,
        });
        patch(index, {
          state: "done",
          detail: `${renditions[0].w} × ${renditions[0].h} px`,
        });
      } catch (error) {
        patch(index, {
          state: "failed",
          detail:
            error instanceof TypeError
              ? "Transfert interrompu. Vérifiez votre connexion, puis réessayez."
              : error instanceof Error &&
                  "data" in error &&
                  error.data === "IMAGE_TOO_LARGE"
                ? IMAGE_SIZE_ERROR
                : humanError(error),
        });
      } finally {
        bitmap?.close();
      }
    }
    // Select once at the end of a batch so the editing form does not
    // reset after each file, or change if the user closed the chooser.
    if (mounted.current && latest)
      onUploaded?.(latest.id, latest.key, credit.trim() || "BOMA Infos");
  };

  const pick = () => input.current?.click();

  return (
    <div className={cn("grid min-w-0 gap-3", className)} aria-busy={busy}>
      <input
        ref={input}
        type="file"
        accept={PHOTO_TYPES}
        multiple={!file}
        hidden
        disabled={busy}
        onChange={(event) => {
          const files = Array.from(event.target.files ?? []);
          event.target.value = "";
          if (file && files[0]) {
            setWarning("");
            setJobs([]);
            setSize("");
            setAlt("");
            setFile(files[0]);
          } else if (!file) void process(files);
        }}
      />

      {file ? (
        <div className="grid min-w-0 gap-3">
          {tooLarge ? (
            <p role="alert" className="type-small text-destructive">
              {IMAGE_SIZE_ERROR}
            </p>
          ) : (
            /* eslint-disable-next-line @next/next/no-img-element */
            <img
              ref={preview}
              key={file.name}
              alt="Aperçu de la photo à importer"
              onLoad={({ currentTarget: image }) => {
                setSize(`${image.naturalWidth} × ${image.naturalHeight} px`);
                if (image.naturalWidth < 1200)
                  setWarning(
                    "Cette photo risque de manquer de netteté en grand. Une largeur d’au moins 1 200 px est conseillée pour la couverture."
                  );
              }}
              onError={() =>
                setWarning(
                  "Photo illisible. Choisissez un fichier JPEG, PNG ou WebP."
                )
              }
              className="h-[min(32dvh,18rem)] w-full rounded-lg bg-surface-muted object-contain"
            />
          )}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0 flex-1">
              <p className="truncate type-small font-medium">{file.name}</p>
              <p className="type-small text-muted-foreground">
                {size ? `${size} · ` : ""}5 Mo maximum par image
              </p>
            </div>
            <ActionButton
              type="button"
              disabled={busy}
              variant="outline"
              onClick={pick}
            >
              Changer de photo
            </ActionButton>
          </div>
          <TextField
            label="Texte alternatif"
            hint="Décrivez brièvement ce que montre la photo pour les lecteurs malvoyants."
            value={alt}
            required
            disabled={busy}
            onChange={(event) => setAlt(event.target.value)}
          />
        </div>
      ) : (
        <div
          onDragOver={(event) => {
            event.preventDefault();
            if (!busy) setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(event) => {
            event.preventDefault();
            setDragging(false);
            void process(Array.from(event.dataTransfer.files));
          }}
          className={cn(
            "grid place-items-center gap-3 rounded-xl border-2 border-dashed p-5 text-center transition-colors",
            dragging
              ? "border-accent bg-accent-surface"
              : "border-border-strong bg-surface-subtle"
          )}
        >
          <ImagePlus aria-hidden="true" className="size-8 text-accent" />
          <div>
            <p className="type-body font-semibold">Déposez vos images ici</p>
            <p className="mt-1 type-small text-muted-foreground">
              JPEG, PNG ou WebP · 5 Mo maximum par image · {MAX_FILES} images
              par envoi.
            </p>
          </div>
          <button
            type="button"
            onClick={pick}
            disabled={busy}
            className={cn(
              "inline-flex items-center justify-center gap-2 rounded-md px-4 type-small font-semibold transition-opacity touch-target disabled:opacity-60",
              autoOpen
                ? "bg-primary text-primary-foreground hover:opacity-90"
                : "border border-border-strong bg-background hover:bg-surface-muted"
            )}
          >
            {busy ? (
              <Loader2 aria-hidden="true" className="size-4 animate-spin" />
            ) : (
              <ImagePlus aria-hidden="true" className="size-4" />
            )}
            {busy ? "Envoi en cours…" : "Choisir des images"}
          </button>
        </div>
      )}

      <TextField
        label="Crédit (facultatif)"
        placeholder="Photographe ou source"
        value={credit}
        disabled={busy}
        onChange={(event) => setCredit(event.target.value)}
        hint={file ? undefined : "Appliqué aux prochains envois."}
      />
      {warning && (
        <p role="status" className="type-small text-warning-token">
          {warning}
        </p>
      )}
      {file && (
        <ActionButton
          type="button"
          disabled={busy || tooLarge || !size || !alt.trim()}
          onClick={() => void process([file])}
          className="justify-self-start"
        >
          <ImagePlus aria-hidden="true" className="size-4" />
          {busy ? "Importation…" : "Utiliser cette photo"}
        </ActionButton>
      )}

      {jobs.length > 0 && (
        <ul className="grid min-w-0 gap-1.5" aria-live="polite">
          {jobs.map((job, index) => (
            <li
              key={`${job.name}-${index}`}
              className="flex min-w-0 flex-wrap items-center gap-2 rounded-md border border-border bg-card px-3 py-2 type-small"
            >
              {job.state === "done" ? (
                <CheckCircle2
                  aria-hidden="true"
                  className="size-4 shrink-0 text-success-token"
                />
              ) : job.state === "failed" ? (
                <TriangleAlert
                  aria-hidden="true"
                  className="size-4 shrink-0 text-destructive"
                />
              ) : (
                <Loader2
                  aria-hidden="true"
                  className="size-4 shrink-0 animate-spin text-muted-foreground"
                />
              )}
              <span className="min-w-0 flex-1 basis-32 truncate">
                {job.name}
              </span>
              <span
                className={cn(
                  "min-w-0 wrap-anywhere",
                  job.state === "failed"
                    ? "text-destructive"
                    : "text-muted-foreground"
                )}
              >
                {job.state === "done"
                  ? `Ajoutée · ${job.detail}`
                  : job.state === "pending"
                    ? "En attente"
                    : job.detail}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Average colour of the picture, painted under it while it loads. */
function dominantColor(bitmap: ImageBitmap): string {
  const canvas = document.createElement("canvas");
  canvas.width = 1;
  canvas.height = 1;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) return "#e5e5e5";
  context.drawImage(bitmap, 0, 0, 1, 1);
  const [r, g, b] = context.getImageData(0, 0, 1, 1).data;
  return `#${[r, g, b].map((c) => c.toString(16).padStart(2, "0")).join("")}`;
}

/** `Conseil des ministres (1).JPG` → `conseil-des-ministres-1-k3x9`. */
function keyFrom(name: string): string {
  const stem = name
    .replace(/\.[^.]+$/, "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
  const suffix = Math.random().toString(36).slice(2, 6);
  return `${stem || "image"}-${suffix}`;
}
