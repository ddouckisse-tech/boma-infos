import type { ArticleResource } from "../convex/model/content";

export function safeEditorialUrl(raw: string): string {
  const input = raw.trim();
  if (
    input.length <= 2048 &&
    /^https?:\/\//i.test(input) &&
    !/[\s\\]/u.test(input)
  ) {
    try {
      const url = new URL(input);
      if (!url.username && !url.password && url.hostname) return url.href;
    } catch {
      /* Return one consistent message to the editor. */
    }
  }
  throw new Error("Indiquez un lien HTTP ou HTTPS valide, sans identifiants.");
}

export function validateResources(items: ArticleResource[]): ArticleResource[] {
  if (items.length > 20) throw new Error("Limite de 20 liens par article.");
  const seen = new Set<string>();
  return items.map(({ kind, title, url }) => {
    const href = safeEditorialUrl(url);
    if (seen.has(href)) throw new Error("Ce lien est déjà présent.");
    seen.add(href);
    if (title.trim().length > 160)
      throw new Error("Le titre du lien dépasse 160 caractères.");
    return { kind, title: title.trim() || new URL(href).hostname, url: href };
  });
}
