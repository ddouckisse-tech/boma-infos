import { ArrowUpRight, ImageIcon, Link2, Play, BookOpen } from "lucide-react";
import type { ArticleResource } from "@/convex/model/content";
import { safeEditorialUrl } from "@/lib/editorial-links";
const labels = {
  source: ["Source", "Source"],
  image: ["Image", "Image"],
  video: ["Vidéo", "Video"],
  related: ["À lire", "Read next"],
};
export function ArticleResources({
  items = [],
  english = false,
}: {
  items?: ArticleResource[];
  english?: boolean;
}) {
  return (
    <>
      {[false, true].map((source) => {
        const links = items
          .filter((i) => (i.kind === "source") === source)
          .flatMap((i) => {
            try {
              return [{ ...i, url: safeEditorialUrl(i.url) }];
            } catch {
              return [];
            }
          });
        if (!links.length) return null;
        return (
          <section
            key={String(source)}
            className="my-8 grid gap-3 border-t border-border pt-5"
          >
            <h2 className="font-display type-h2">
              {source
                ? "Sources"
                : english
                  ? "Explore further"
                  : "Pour aller plus loin"}
            </h2>
            {links.map(({ url, title, kind }, index) => {
              const Icon = {
                video: Play,
                image: ImageIcon,
                related: BookOpen,
                source: Link2,
              }[kind];
              const host = new URL(url).hostname;
              return (
                <a
                  key={url + index}
                  href={url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="group flex items-center gap-3 rounded-xl border border-border p-3 hover:bg-surface-muted focus-visible:outline-2"
                >
                  <span className="bg-emerald-500/10 text-emerald-800 dark:text-emerald-300 grid size-12 shrink-0 place-items-center rounded-lg">
                    <Icon aria-hidden size={22} />
                  </span>
                  <span className="min-w-0 flex-1 wrap-anywhere">
                    <small className="block font-semibold tracking-wide text-muted-foreground uppercase">
                      {labels[kind][english ? 1 : 0]}
                    </small>
                    <strong className="block group-hover:underline">
                      {title || host}
                    </strong>
                    <small className="block text-muted-foreground">
                      {host}
                    </small>
                  </span>
                  <ArrowUpRight aria-hidden className="size-5 shrink-0" />
                </a>
              );
            })}
          </section>
        );
      })}
    </>
  );
}
