"use client";

import { useEffect, useRef, useState } from "react";
import { Pause, Play, Zap } from "lucide-react";
import { usePreferences } from "@/components/providers/preferences-provider";
import "./flash-ticker.css";

type Title = { message: string; href: string };

export function FlashTicker({ items }: { items: readonly Title[] }) {
  const { locale } = usePreferences();
  const [paused, setPaused] = useState(false);
  const windowRef = useRef<HTMLDivElement>(null);
  const en = locale === "en";
  const label = en ? "News flash" : "Flash info";
  const action = paused
    ? en
      ? "Resume scrolling"
      : "Reprendre le défilement"
    : en
      ? "Pause scrolling"
      : "Mettre le défilement en pause";

  useEffect(() => {
    const viewport = windowRef.current;
    const list = viewport?.querySelector("ul");
    if (!viewport || !list || !items.length) return;
    const measure = () => {
      // One full copy per cycle, at a constant reading speed even as the list grows.
      const width = list.getBoundingClientRect().width;
      viewport.style.setProperty(
        "--flash-duration",
        Math.max(8, width / 42) + "s"
      );
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(viewport);
    observer.observe(list);
    return () => observer.disconnect();
  }, [items.length]);

  if (!items.length) return null;
  const Icon = paused ? Play : Pause;
  return (
    <aside className="flash-ticker" aria-label={label} data-paused={paused}>
      <div className="flash-ticker__bar mx-auto max-w-page page-gutter">
        <strong>
          <Zap size={16} aria-hidden="true" fill="currentColor" />
          {label}
        </strong>
        <button
          type="button"
          onClick={() => setPaused((value) => !value)}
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
                    <a href={href} tabIndex={copy ? -1 : undefined}>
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
