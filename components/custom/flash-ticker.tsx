"use client";

import { useEffect, useRef, useState } from "react";
import { Pause, Play, Zap } from "lucide-react";
import { usePreferences } from "@/components/providers/preferences-provider";
import "./flash-ticker.css";

type Title = { message: string; href: string };

export function FlashTicker({ items }: { items: readonly Title[] }) {
  const { locale } = usePreferences();
  const [expanded, setExpanded] = useState(false);
  const windowRef = useRef<HTMLDivElement>(null);
  const en = locale === "en";
  const label = en ? "News flash" : "Flash info";
  const action = expanded
    ? en
      ? "Resume scrolling"
      : "Reprendre le défilement"
    : en
      ? "Pause and read all headlines"
      : "Pause et lecture de tous les flashs";

  useEffect(() => {
    const viewport = windowRef.current;
    const list = viewport?.querySelector("ul");
    if (!viewport || !list || expanded) return;
    const measure = () => {
      // One full copy per cycle, at a constant reading speed even as the list grows.
      const width = list.getBoundingClientRect().width;
      viewport.style.setProperty(
        "--flash-duration",
        Math.max(8, width / 42) + "s"
      );
      viewport.dataset.fits = String(width <= viewport.clientWidth);
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(viewport);
    observer.observe(list);
    return () => observer.disconnect();
  }, [expanded, items.length]);

  if (!items.length) return null;
  const Icon = expanded ? Play : Pause;
  return (
    <aside className="flash-ticker" aria-label={label} data-open={expanded}>
      <div className="flash-ticker__bar mx-auto max-w-page page-gutter">
        <strong>
          <Zap size={16} aria-hidden="true" fill="currentColor" />
          {label}
        </strong>
        <button
          type="button"
          onClick={() => setExpanded(!expanded)}
          aria-label={action}
          title={action}
        >
          <Icon size={17} fill="currentColor" aria-hidden="true" />
        </button>
        <div className="flash-ticker__viewport" ref={windowRef}>
          {[false, true].map((copy) => (
            <ul key={String(copy)} aria-hidden={copy || undefined}>
              {items.map(({ message, href }, i) => (
                <li key={i} lang="fr">
                  {href ? (
                    <a
                      href={href}
                      tabIndex={copy ? -1 : undefined}
                      onFocus={(e) => {
                        if (e.currentTarget.matches(":focus-visible"))
                          setExpanded(true);
                      }}
                    >
                      {message}
                    </a>
                  ) : (
                    message
                  )}
                </li>
              ))}
            </ul>
          ))}
        </div>
      </div>
    </aside>
  );
}
