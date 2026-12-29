"use client";
import { useState } from "react";
import type { ArticleResource } from "@/convex/model/content";
import { validateResources } from "@/lib/editorial-links";
import { ActionButton } from "./action-button";
import { TextField, SelectField } from "./form-field";
const blank: ArticleResource = { kind: "source", title: "", url: "" };
export function ResourceEditor({
  value,
  onChange,
  onPendingChange,
}: {
  value: ArticleResource[];
  onPendingChange?: (pending: boolean) => void;
  onChange: (items: ArticleResource[]) => void;
}) {
  const [draft, replaceDraft] = useState(blank);
  function setDraft(next: ArticleResource) {
    replaceDraft(next);
    onPendingChange?.(
      next !== blank &&
        (editing !== null || !!(next.title.trim() || next.url.trim()))
    );
  }
  const [editing, setEditing] = useState<number | null>(null);
  const [error, setError] = useState("");
  const clear = () => {
    setDraft(blank);
    setEditing(null);
    setError("");
  };
  function commit() {
    try {
      onChange(
        validateResources(
          editing === null
            ? [...value, draft]
            : value.map((r, i) => (i === editing ? draft : r))
        )
      );
      clear();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Vérifiez le lien.");
    }
  }
  return (
    <div
      id="sources"
      className="grid scroll-mt-36 gap-3 rounded-xl border border-border p-4 lg:scroll-mt-48"
    >
      <h3 className="font-display text-xl font-bold">Suite et sources</h3>
      <p className="type-small text-muted-foreground">
        Les sources sont regroupées après les liens de lecture, les images et
        les vidéos. Validez chaque lien avant d’enregistrer l’article.
      </p>
      {value.map((r, i) => (
        <div className="grid gap-2 border-b border-border pb-3" key={r.url}>
          <strong className="wrap-anywhere">{r.title}</strong>
          <small className="wrap-anywhere">{r.url}</small>
          <div className="flex flex-wrap gap-3 text-sm underline">
            <button
              type="button"
              disabled={editing !== null || !!(draft.title || draft.url)}
              onClick={() => {
                setEditing(i);
                setDraft(r);
                setError("");
              }}
            >
              Modifier
            </button>
            {i > 0 && (
              <button
                type="button"
                disabled={editing !== null || !!(draft.title || draft.url)}
                onClick={() => {
                  const next = [...value];
                  next.splice(i - 1, 0, ...next.splice(i, 1));
                  onChange(next);
                }}
              >
                Remonter
              </button>
            )}
            <button
              type="button"
              disabled={editing !== null || !!(draft.title || draft.url)}
              onClick={() => onChange(value.filter((_, k) => k !== i))}
            >
              Retirer
            </button>
          </div>
        </div>
      ))}
      <SelectField
        label="Type de lien"
        value={draft.kind}
        onChange={(e) =>
          setDraft({
            ...draft,
            kind: e.target.value as ArticleResource["kind"],
          })
        }
        options={[
          { value: "source", label: "Source" },
          { value: "related", label: "À lire ensuite" },
          { value: "image", label: "Image" },
          { value: "video", label: "Vidéo" },
        ]}
      />
      <TextField
        label="Titre du lien"
        placeholder="Nom du document, du média ou de la publication"
        maxLength={160}
        value={draft.title}
        onChange={(e) => setDraft({ ...draft, title: e.target.value })}
      />
      <TextField
        label="Adresse web"
        placeholder="https://…"
        value={draft.url}
        onChange={(e) => setDraft({ ...draft, url: e.target.value })}
      />
      {error && (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      )}
      <div className="flex flex-wrap gap-3">
        <ActionButton variant="outline" type="button" onClick={commit}>
          {editing === null ? "Ajouter le lien" : "Valider le lien"}
        </ActionButton>
        {(editing !== null || draft.title || draft.url) && (
          <button type="button" onClick={clear}>
            Annuler
          </button>
        )}
      </div>
    </div>
  );
}
