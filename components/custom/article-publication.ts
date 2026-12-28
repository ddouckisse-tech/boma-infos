import type { Block } from "@/convex/model/content";
import { plainText } from "@/convex/model/text";
import type { WorkflowStatus } from "@/lib/private";

// Saving either of these changes the edition that readers will see.
export function requiresExplicitSave(status: WorkflowStatus) {
  return status === "published" || status === "scheduled";
}

type PhotoFields = {
  heroMediaKey: string;
  body: readonly Block[];
  galleryMediaKeys: readonly string[];
};

export function inlinePhotoKeys(body: readonly Block[]) {
  const keys = new Set<string>();
  for (const block of body) {
    if (block.type === "image" && block.mediaKey) keys.add(block.mediaKey);
    if (block.type === "video" && block.posterMediaKey)
      keys.add(block.posterMediaKey);
  }
  return keys;
}

/** Match the public gallery. Do not repeat the cover or a photo embedded in the text. */
export function galleryKeys(article: PhotoFields) {
  const inline = inlinePhotoKeys(article.body);
  return [...new Set(article.galleryMediaKeys)].filter(
    (key) => key && key !== article.heroMediaKey && !inline.has(key)
  );
}

/** The picker emits an empty key to remove a photo. A duplicate leaves the old slot intact. */
export function editGallery(article: PhotoFields, index: number, key: string) {
  const next = galleryKeys(article);
  if (index < 0 || index > next.length) return null;
  if (key && key !== next[index] && photoKeys(article).includes(key))
    return null;
  if (key) next[index] = key;
  else next.splice(index, 1);
  return next;
}

export function movePhoto(
  keys: readonly string[],
  index: number,
  step: 1 | -1
) {
  const next = [...keys];
  const target = index + step;
  if (next[index] && next[target])
    [next[index], next[target]] = [next[target], next[index]];
  return next;
}

/** Cover first, then illustrations and posters, then the gallery. */
export function photoKeys(article: PhotoFields) {
  return [
    ...new Set([
      article.heroMediaKey,
      ...inlinePhotoKeys(article.body),
      ...article.galleryMediaKeys,
    ]),
  ].filter(Boolean);
}

/** Early feedback in the editor. Convex checks the actual files and permissions. */
export function publicationChecks(
  article: PhotoFields & { title: string; dek: string }
) {
  const length = plainText(article.body).trim().length;
  return [
    { target: "titre", label: "Titre", ready: !!article.title.trim() },
    { target: "photo", label: "Photo", ready: photoKeys(article).length > 0 },
    { target: "chapo", label: "Chapô", ready: !!article.dek.trim() },
    {
      target: "corps",
      label: length < 200 ? `Texte · ${length}/200 caractères` : "Texte",
      ready: length >= 200,
    },
  ];
}
