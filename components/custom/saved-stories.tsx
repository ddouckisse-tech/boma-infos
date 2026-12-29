"use client";
import { useState, useSyncExternalStore } from "react";
import { Bookmark } from "lucide-react";
import { usePreferences } from "@/components/providers/preferences-provider";
import { ArticleLink } from "./article-link";

type Story = { slug: string; title: string };
const key = "boma:saved:v1";
function subscribe(refresh: () => void) {
  window.addEventListener("storage", refresh);
  window.addEventListener(key, refresh);
  return () => {
    window.removeEventListener("storage", refresh);
    window.removeEventListener(key, refresh);
  };
}
function snapshot() {
  try {
    return localStorage.getItem(key) || "[]";
  } catch {
    return "[]";
  }
}
function read(raw: string): Story[] {
  try {
    return JSON.parse(raw).filter(
      (s: Story) =>
        typeof s?.slug === "string" &&
        /^[a-z0-9-]+$/.test(s.slug) &&
        typeof s.title === "string"
    );
  } catch {
    return [];
  }
}
function useList() {
  return read(useSyncExternalStore(subscribe, snapshot, () => "[]"));
}
export function SaveStory({ slug, title }: Story) {
  const saved = useList().some((s) => s.slug === slug);
  const en = usePreferences().locale === "en";
  const [error, setError] = useState(false);
  const label = saved
    ? en
      ? "Remove from bookmarks"
      : "Retirer des favoris"
    : en
      ? "Bookmark"
      : "Ajouter aux favoris";
  function toggle() {
    try {
      const list = read(snapshot()).filter((s) => s.slug !== slug);
      if (!saved) list.unshift({ slug, title });
      localStorage.setItem(key, JSON.stringify(list));
      setError(false);
      window.dispatchEvent(new Event(key));
    } catch {
      setError(true);
    }
  }
  return (
    <div className="story-save">
      <button
        type="button"
        onClick={toggle}
        title={label}
        aria-label={label}
        aria-pressed={saved}
      >
        <Bookmark
          size={20}
          aria-hidden="true"
          fill={saved ? "currentColor" : "none"}
        />
      </button>
      {error && (
        <span role="alert">
          {en ? "Storage unavailable" : "Stockage indisponible"}
        </span>
      )}
    </div>
  );
}
export function SavedStories() {
  const en = usePreferences().locale === "en";
  const list = useList();
  return list.length ? (
    <ul className="divide-y divide-border">
      {list.map((s) => (
        <li
          key={s.slug}
          className="flex items-center justify-between gap-4 py-4"
        >
          <ArticleLink
            slug={s.slug}
            className="font-display type-h3 hover:underline"
          >
            {s.title}
          </ArticleLink>
          <SaveStory {...s} />
        </li>
      ))}
    </ul>
  ) : (
    <p>
      {en
        ? "Tap the bookmark on an article to save it here."
        : "Touchez le marque-page d’un article pour le retrouver ici."}
    </p>
  );
}
