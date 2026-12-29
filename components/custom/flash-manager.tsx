"use client";

import { useState } from "react";
import { useMutation, useQuery } from "convex/react";
import {
  ArrowDown,
  ArrowUp,
  Eye,
  EyeOff,
  Pencil,
  Plus,
  Trash2,
  Zap,
} from "lucide-react";
import { toast } from "sonner";
import { api } from "@/convex/_generated/api";
import type { FlashFeed, FlashItem } from "@/convex/model/content";
import { humanError } from "@/lib/private";
import { ActionButton } from "./action-button";
import { OfficeHeader } from "./office-header";
import { FlashTicker } from "./flash-ticker";
import { Modal } from "./modal";

type Draft = { revision: number; index: number | null; item: FlashItem };
const field =
  "mt-1 block w-full rounded-md border border-border-strong bg-background p-3 text-base font-normal";

export function FlashManager() {
  const feed = useQuery(api.settings.flashEditor, {});
  const save = useMutation(api.settings.saveFlashFeed);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  if (!feed) return <p role="status">Chargement des flashs…</p>;
  const { items, revision, enabled } = feed;
  const active = items.filter((row) => row.enabled);
  const showing = enabled && active.length > 0;
  const changed = draft !== null && draft.revision !== revision;
  const creating = draft?.index === null;
  const willEnable = enabled || !active.length;
  const close = () => {
    if (!pending) {
      setDraft(null);
      setError("");
    }
  };
  const open = (index: number | null) => {
    setError("");
    setDraft({
      index,
      revision,
      item:
        index === null
          ? { message: "", href: "", enabled: true }
          : items[index],
    });
  };
  const commit = async (next: FlashFeed) => {
    if (pending) return;
    setError("");
    setPending(true);
    try {
      const saved = await save(next);
      setDraft(null);
      toast.success(
        saved.enabled
          ? "Bandeau enregistré. L’accueil sera actualisé au prochain rafraîchissement."
          : "Liste enregistrée. Le bandeau est masqué."
      );
    } catch (e) {
      setError(
        e && typeof e === "object" && "data" in e && typeof e.data === "string"
          ? e.data
          : humanError(e)
      );
    } finally {
      setPending(false);
    }
  };
  const move = (index: number, to: number) => {
    const next = items.slice();
    [next[index], next[to]] = [next[to], next[index]];
    void commit({ ...feed, items: next });
  };
  const change = (patch: Partial<FlashItem>) => {
    if (draft) setDraft({ ...draft, item: { ...draft.item, ...patch } });
  };
  const problem = error && (
    <p
      role="alert"
      className="bg-destructive/10 p-3 type-small text-destructive"
    >
      {error}
    </p>
  );
  return (
    <>
      <OfficeHeader
        icon={Zap}
        title="Flash info"
        description="Les titres défilent sur l’accueil, dans l’ordre de cette liste. Chaque modification est enregistrée dès sa validation."
        actions={
          <ActionButton
            onClick={() => open(null)}
            disabled={pending || items.length >= 30}
            className="gap-1.5 bg-[#ff995f] px-4 text-[#171e2a] hover:bg-[#ffab78]"
          >
            <Plus size={18} />
            Ajouter un flash
          </ActionButton>
        }
      />
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <strong className="type-body">
          {showing
            ? `${active.length} flash${active.length > 1 ? "s" : ""} en ligne`
            : "Bandeau masqué"}
        </strong>
        {active.length > 0 && (
          <ActionButton
            variant="outline"
            disabled={pending}
            onClick={() => void commit({ ...feed, enabled: !enabled })}
          >
            {enabled ? "Suspendre le bandeau" : "Activer le bandeau"}
          </ActionButton>
        )}
      </div>
      {showing && (
        <div className="mb-5">
          <FlashTicker items={active} />
        </div>
      )}
      {items.length === 0 && (
        <p className="bg-card p-5">
          Touchez « Ajouter un flash » pour publier le premier titre.
        </p>
      )}
      {items.length >= 30 && (
        <p className="mb-4 type-small">
          Limite de 30 flashs atteinte. Retirez un ancien titre pour en ajouter
          un autre.
        </p>
      )}
      {!draft && problem}
      <ol className="grid gap-3">
        {items.map((item, i) => (
          <li className="min-w-0 bg-card p-4" key={i}>
            <div className="flex items-center gap-2 type-small font-bold">
              <span className="text-muted-foreground tabular-nums">
                {String(i + 1).padStart(2, "0")}
              </span>
              <span
                className={
                  enabled && item.enabled
                    ? "text-success-token"
                    : "text-muted-foreground"
                }
              >
                {!item.enabled ? "Masqué" : enabled ? "En ligne" : "En pause"}
              </span>
            </div>
            <p className="my-2 text-base font-semibold wrap-anywhere">
              {item.message}
            </p>
            {item.href && (
              <a
                href={item.href}
                target="_blank"
                rel="noopener noreferrer"
                className="block type-small wrap-anywhere underline"
              >
                {item.href}
              </a>
            )}
            <div className="mt-2 flex flex-wrap items-center gap-1">
              <ActionButton
                variant="ghost"
                className="gap-1.5 px-2"
                disabled={pending}
                onClick={() => open(i)}
              >
                <Pencil size={15} /> Modifier
              </ActionButton>
              <ActionButton
                variant="ghost"
                className="gap-1.5 px-2"
                disabled={pending}
                onClick={() =>
                  void commit({
                    ...feed,
                    enabled: willEnable,
                    items: items.map((row, j) =>
                      j === i ? { ...row, enabled: !row.enabled } : row
                    ),
                  })
                }
              >
                {item.enabled ? <EyeOff size={16} /> : <Eye size={16} />}
                {item.enabled ? "Masquer" : willEnable ? "Publier" : "Inclure"}
              </ActionButton>
              <div className="ms-auto flex">
                <ActionButton
                  shape="icon"
                  variant="ghost"
                  disabled={pending || i === 0}
                  aria-label={`Monter le flash ${i + 1}`}
                  onClick={() => move(i, i - 1)}
                >
                  <ArrowUp />
                </ActionButton>
                <ActionButton
                  shape="icon"
                  variant="ghost"
                  disabled={pending || i === items.length - 1}
                  aria-label={`Descendre le flash ${i + 1}`}
                  onClick={() => move(i, i + 1)}
                >
                  <ArrowDown />
                </ActionButton>
                <ActionButton
                  shape="icon"
                  variant="ghost"
                  disabled={pending}
                  className="text-destructive"
                  aria-label={`Supprimer le flash ${i + 1}`}
                  onClick={() => {
                    if (
                      window.confirm(
                        `Supprimer définitivement ce flash ?\n\n${item.message}`
                      )
                    )
                      void commit({
                        ...feed,
                        items: items.filter((_, j) => i !== j),
                      });
                  }}
                >
                  <Trash2 />
                </ActionButton>
              </div>
            </div>
          </li>
        ))}
      </ol>
      <Modal
        variant="panel"
        open={draft !== null}
        onClose={close}
        label={creating ? "Ajouter un flash" : "Modifier le flash"}
        className="max-w-lg"
      >
        {draft && (
          <form
            className="grid gap-4 p-5"
            onSubmit={(e) => {
              e.preventDefault();
              if (changed || pending || !draft.item.message.trim()) return;
              const next = items.slice();
              next[draft.index ?? next.length] = draft.item;
              void commit({
                revision: draft.revision,
                enabled: willEnable,
                items: next,
              });
            }}
          >
            <h2 className="type-h2">
              {creating ? "Ajouter un flash" : "Modifier le flash"}
            </h2>
            <label className="font-semibold">
              Titre du flash
              <textarea
                required
                maxLength={240}
                className={field}
                rows={4}
                value={draft.item.message}
                onChange={(e) => change({ message: e.target.value })}
                disabled={pending}
              />
              <span className="block text-right type-small font-normal text-muted-foreground">
                {draft.item.message.length} / 240
              </span>
            </label>
            <label className="font-semibold">
              Lien vers l’article (facultatif)
              <input
                type="url"
                maxLength={2048}
                className={field}
                placeholder="https://…"
                value={draft.item.href}
                onChange={(e) => change({ href: e.target.value })}
                disabled={pending}
              />
            </label>
            <label className="flex min-h-11 items-center gap-3">
              <input
                type="checkbox"
                className="size-5"
                checked={draft.item.enabled}
                onChange={(e) => change({ enabled: e.target.checked })}
                disabled={pending}
              />
              Inclure dans le bandeau
            </label>
            {!willEnable && (
              <p className="type-small">
                Le bandeau reste en pause jusqu’à sa réactivation.
              </p>
            )}
            {changed && (
              <p role="alert">
                La liste vient de changer. Copiez votre texte, puis rouvrez le
                formulaire.
              </p>
            )}
            {problem}
            <div className="flex flex-wrap justify-end gap-2">
              <ActionButton
                type="button"
                disabled={pending}
                variant="outline"
                onClick={close}
              >
                Annuler
              </ActionButton>
              <ActionButton
                type="submit"
                disabled={pending || changed || !draft.item.message.trim()}
              >
                {pending
                  ? "Enregistrement…"
                  : creating && willEnable && draft.item.enabled
                    ? "Publier le flash"
                    : "Enregistrer"}
              </ActionButton>
            </div>
          </form>
        )}
      </Modal>
    </>
  );
}
