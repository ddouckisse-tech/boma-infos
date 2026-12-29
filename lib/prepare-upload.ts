import { IMAGE_SIZE_ERROR, MAX_IMAGE_BYTES } from "./image-limits";

/** All versions are drawn from the decoded source, never another rendition. */
const SIZES = [240, 320, 640, 960, 1280, 1920];

export function uploadWidths(width: number): number[] {
  return [...SIZES.filter((size) => size < width), width];
}

export async function decodePhoto(file: File): Promise<ImageBitmap> {
  if (file.size > MAX_IMAGE_BYTES) throw new Error(IMAGE_SIZE_ERROR);
  if (!file.type.startsWith("image/") || file.type === "image/svg+xml") {
    throw new Error("Choisissez une photo au format JPEG, PNG ou WebP.");
  }
  try {
    return await createImageBitmap(file, { imageOrientation: "from-image" });
  } catch {
    throw new Error(
      "Le navigateur ne peut pas lire cette photo. Exportez-la en JPEG ou PNG, puis réessayez."
    );
  }
}

type Format = "webp" | "png" | "jpeg";

/** Re-encoding removes EXIF (including GPS). Never flatten transparency. */
export async function encodePhoto(
  bitmap: ImageBitmap,
  width: number,
  inputType: string,
  canvas = document.createElement("canvas")
): Promise<{ blob: Blob; format: Format; w: number; h: number }> {
  let w = Math.min(bitmap.width, width);
  let h = Math.max(1, Math.round((bitmap.height * w) / bitmap.width));
  const full = w === bitmap.width;
  const quality = full ? 0.97 : 0.94;
  const encode = (format: Format, level = quality) =>
    new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, `image/${format}`, level)
    );
  try {
    canvas.width = w;
    canvas.height = h;
    const context = canvas.getContext("2d");
    if (!context)
      throw new Error("Le navigateur ne peut pas préparer cette photo.");
    context.imageSmoothingQuality = "high";
    context.drawImage(bitmap, 0, 0, w, h);
    // Safari can return a PNG instead of the requested WebP. Prefer JPEG
    // there for opaque photographs, PNG for anything that may have alpha.
    let blob = await encode(full && inputType === "image/png" ? "png" : "webp");
    if (!blob || blob.type !== "image/webp") {
      if (inputType === "image/jpeg") blob = await encode("jpeg");
      else if (blob?.type !== "image/png") blob = await encode("png");
    }
    // A re-encoded original can be larger than the selected file. Retry
    // from the same pixels, retaining transparency and stripping EXIF.
    if (blob && blob.size > MAX_IMAGE_BYTES) {
      for (const level of [0.88, 0.76, 0.62, 0.48]) {
        const candidate = await encode(
          inputType === "image/jpeg" && blob.type === "image/jpeg"
            ? "jpeg"
            : "webp",
          level
        );
        if (candidate?.size && candidate.size < blob.size) blob = candidate;
        if (blob.size <= MAX_IMAGE_BYTES || candidate?.type === "image/png")
          break;
      }
    }
    // PNG encoders can ignore quality hints. Resize only if compression
    // alone was insufficient, always drawing from the decoded source.
    for (
      let retry = 0;
      blob && blob.size > MAX_IMAGE_BYTES && retry < 4 && w > 1;
      retry++
    ) {
      const nextWidth = Math.max(
        1,
        Math.floor(w * 0.92 * Math.sqrt(MAX_IMAGE_BYTES / blob.size))
      );
      w = nextWidth;
      h = Math.max(1, Math.round((bitmap.height * w) / bitmap.width));
      canvas.width = w;
      canvas.height = h;
      context.imageSmoothingQuality = "high";
      context.drawImage(bitmap, 0, 0, w, h);
      blob = await encode(
        blob.type === "image/jpeg"
          ? "jpeg"
          : blob.type === "image/png"
            ? "png"
            : "webp",
        0.82
      );
    }
    if (blob && blob.size > MAX_IMAGE_BYTES)
      throw new Error(
        "Cette version dépasse 5 Mo après conversion. Réduisez les dimensions de l’image."
      );
    if (
      !blob?.size ||
      !["image/webp", "image/jpeg", "image/png"].includes(blob.type)
    ) {
      throw new Error(
        "Impossible de préparer la photo à cette résolution. Essayez depuis un ordinateur."
      );
    }
    return { blob, format: blob.type.slice(6) as Format, w, h };
  } finally {
    // Release the backing store before preparing the next size on mobile.
    canvas.width = 0;
    canvas.height = 0;
  }
}
