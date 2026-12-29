"use client";

import {
  use,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import { ResourceEditor } from "@/components/custom/resource-editor";
import type { ArticleResource } from "@/convex/model/content";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  useAction,
  useMutation,
  useQuery,
  useConvexConnectionState,
} from "convex/react";
import {
  ArrowDown,
  ArrowUp,
  Check,
  ChevronDown,
  Eye,
  ExternalLink,
  History,
  Images,
  Save,
  Send,
  Sparkles,
  Trash2,
  Undo2,
} from "lucide-react";
import { toast } from "sonner";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import type { Block } from "@/convex/model/content";
import { ActionButton } from "@/components/custom/action-button";
import { AgentSuggestionCard } from "@/components/custom/agent-suggestion-card";
import { ArticleLeaveGuard } from "@/components/custom/private-shell";
import {
  editGallery,
  galleryKeys,
  movePhoto,
  publicationChecks,
  requiresExplicitSave,
} from "@/components/custom/article-publication";
import { ArticlePreview } from "@/components/custom/article-preview";
import { Editor } from "@/components/custom/editor";
import {
  SelectField,
  TextAreaField,
  TextField,
} from "@/components/custom/form-field";
import { MediaPicker } from "@/components/custom/media-picker";
import { PartnerTag } from "@/components/custom/partner-tag";
import { StatusPill } from "@/components/custom/status-pill";
import { formatDateTime, humanError } from "@/lib/private";

const AUTOSAVE_MS = 4000;

type AgentKey =
  | "relecture"
  | "titraille"
  | "seo"
  | "media"
  | "moderation"
  | "diffusion"
  | "transcription";

/** Agents an editor can fire from this screen. Agent 4 lives in the media
 *  library and agent 5 in the deposits queue. */
const EDITOR_AGENTS: { key: AgentKey; label: string; hint: string }[] = [
  {
    key: "relecture",
    label: "Relecture",
    hint: "Typographie française, orthographe, style maison.",
  },
  {
    key: "titraille",
    label: "Titraille",
    hint: "Trois titres, un chapô, une accroche, une méta-description.",
  },
  {
    key: "seo",
    label: "Référencement",
    hint: "Slug, métadonnées, mots-clés, maillage interne.",
  },
  {
    key: "diffusion",
    label: "Diffusion",
    hint: "Déclinaisons LinkedIn, WhatsApp et Facebook.",
  },
];

/**
 * Article editor — CDC §4.4.
 *
 * Autosave drafts after four seconds of quiet, version history, preview, and the
 * agent proposals **in the flank** rather than inline: a suggestion must
 * never look like something the text already says. Each one is accepted or
 * rejected on its own (`AgentSuggestionCard`), and rejecting one stops it
 * coming back.
 */
export default function ArticleEditorPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = use(params);
  return <ArticleEditor key={id} articleId={id as Id<"articles">} />;
}

function ArticleEditor({ articleId }: { articleId: Id<"articles"> }) {
  const router = useRouter();
  const canLeaveRef = useContext(ArticleLeaveGuard);
  const viewer = useQuery(api.accounts.me, {});

  const article = useQuery(api.newsroom.get, { id: articleId });
  const options = useQuery(api.newsroom.editorOptions, {});
  const versions = useQuery(api.newsroom.versions, { id: articleId });
  const agent = useQuery(api.agents.forTarget, {
    targetType: "article",
    targetId: articleId,
  });

  const save = useMutation(api.newsroom.save);
  const setStatus = useMutation(api.newsroom.setStatus);
  const remove = useMutation(api.newsroom.remove);
  const restore = useMutation(api.newsroom.restoreVersion);
  const runAgent = useAction(api.agentRuntime.runOnArticle);
  const transcribe = useAction(api.agentRuntime.transcribe);

  const [form, setForm] = useState<{
    title: string;
    slug: string;
    dek: string;
    body: Block[];
    categorySlug: string;
    subCategorySlug: string;
    resources: ArticleResource[];
    authorSlug: string;
    heroMediaKey: string;
    galleryMediaKeys: string[];
    keyPoints: string;
    seoTitle: string;
    seoDescription: string;
    seoKeywords: string;
    feature: "lead" | "top" | "dossier" | "none";
    tags: string;
  } | null>(null);
  const [galleryOpen, setGalleryOpen] = useState(false);
  const [preview, setPreview] = useState(false);
  const [savedAt, setSavedAt] = useState(0);
  const [busy, setBusy] = useState(false);
  const [dirty, setDirty] = useState(false);
  const { isWebSocketConnected: online } = useConvexConnectionState();
  const [problem, setProblem] = useState("");
  const [pendingLink, setPendingLink] = useState(false);
  const lastOwnSave = useRef(-1);
  const acting = useRef(false);
  const [loadedStamp, setLoadedStamp] = useState(-1);
  const revision = useRef(0);
  const saveQueue = useRef<Promise<unknown>>(Promise.resolve());

  /**
   * Synchronisation avec le serveur, faite au rendu plutôt que dans un effet.
   *
   * Deux exigences contradictoires à tenir ensemble : ne **jamais** écraser
   * une frappe en cours (garde-fou `dirty`), et recharger quand le document
   * a changé côté serveur — ce qui arrive chaque fois qu'on accepte une
   * proposition d'agent, puisque c'est une mutation Convex qui réécrit
   * l'article. Sans ce rechargement, l'éditeur garderait l'ancienne valeur à
   * l'écran et le prochain enregistrement automatique l'écrirait par-dessus
   * la correction acceptée.
   */
  if (
    article &&
    !dirty &&
    !preview &&
    !busy &&
    !pendingLink &&
    loadedStamp !== article.updatedAt &&
    article.updatedAt >= savedAt
  ) {
    setLoadedStamp(article.updatedAt);
    setForm({
      title: article.title,
      slug: article.slug,
      dek: article.dek,
      body: [...article.body],
      categorySlug: article.categorySlug,
      subCategorySlug: article.subCategorySlug ?? "",
      resources: article.resources ?? [],
      authorSlug: article.authorSlug,
      heroMediaKey: article.heroMediaKey ?? "",
      galleryMediaKeys: [...article.galleryMediaKeys],
      keyPoints: article.keyPoints.join("\n"),
      seoTitle: article.seo.title ?? "",
      seoDescription: article.seo.description,
      seoKeywords: article.seo.keywords.join(", "),
      feature: article.feature,
      tags: article.tags.join(", "),
    });
  }

  const permissions: readonly string[] = viewer?.permissions ?? [];
  const manualSave = article && requiresExplicitSave(article.status);
  const editable =
    article?.editable &&
    permissions.includes("articles:write") &&
    (!manualSave || permissions.includes("articles:publish"));
  const canPublish = editable && permissions.includes("articles:publish");
  const persist = useCallback(
    async (auto: boolean, publish = false) => {
      if (!form || !editable)
        throw new Error("Cet article est en lecture seule.");
      const savedRevision = revision.current;
      const pendingSave = saveQueue.current.then(async () => {
        // Une sauvegarde de ce même onglet peut déjà être en cours.
        const saved = await save({
          expectedUpdatedAt: Math.max(lastOwnSave.current, loadedStamp),
          publish,
          id: articleId,
          title: form.title,
          dek: form.dek,
          body: form.body,
          categorySlug: form.categorySlug,
          subCategorySlug: form.subCategorySlug || undefined,
          resources: form.resources,
          authorSlug: form.authorSlug,
          heroMediaKey: form.heroMediaKey || undefined,
          galleryMediaKeys: form.galleryMediaKeys,
          keyPoints: form.keyPoints.split("\n").filter((line) => line.trim()),
          seo: {
            title: form.seoTitle || undefined,
            description: form.seoDescription,
            keywords: form.seoKeywords
              .split(",")
              .map((word) => word.trim())
              .filter(Boolean),
          },
          feature: form.feature,
          tags: form.tags
            .split(",")
            .map((word) => word.trim())
            .filter(Boolean),
          slug: form.slug,
          auto,
        });
        lastOwnSave.current = saved.updatedAt;
        return saved;
      });
      saveQueue.current = pendingSave.catch(() => undefined);
      const result = await pendingSave;
      setSavedAt(result.updatedAt);
      setProblem("");
      if (revision.current === savedRevision) setDirty(false);
      return result;
    },
    [articleId, editable, form, save, loadedStamp]
  );

  // Ne jamais appliquer une frappe directement à l’édition en ligne ou programmée.
  useEffect(() => {
    if (
      !form ||
      !dirty ||
      busy ||
      !online ||
      preview ||
      manualSave ||
      !editable
    )
      return;
    const timer = setTimeout(() => {
      if (!acting.current)
        void persist(true).catch((error) => setProblem(humanError(error)));
    }, AUTOSAVE_MS);
    return () => clearTimeout(timer);
  }, [form, dirty, busy, online, preview, manualSave, editable, persist]);

  /**
   * Garde-fou de fermeture : l'enregistrement automatique attend quatre
   * secondes, et personne ne doit perdre un paragraphe parce qu'il a fermé
   * l'onglet trois secondes trop tôt.
   */
  useEffect(() => {
    if (!dirty && !busy && !pendingLink) return;
    if (canLeaveRef) {
      canLeaveRef.current = () => {
        if (busy) {
          toast.info(
            "Attendez la fin de l’opération avant de quitter l’article."
          );
          return false;
        }
        return window.confirm(
          "Quitter cet article sans enregistrer vos dernières modifications ?"
        );
      };
    }
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = true;
    };
    window.addEventListener("beforeunload", warn);
    return () => {
      if (canLeaveRef) canLeaveRef.current = () => true;
      window.removeEventListener("beforeunload", warn);
    };
  }, [dirty, busy, pendingLink, canLeaveRef]);

  const update = <Key extends keyof NonNullable<typeof form>>(
    key: Key,
    value: NonNullable<typeof form>[Key]
  ) => {
    revision.current += 1;
    setProblem("");
    setDirty(true);
    setForm((current) => {
      if (!current) return current;
      const next = { ...current, [key]: value };
      if (key === "heroMediaKey" || key === "body")
        next.galleryMediaKeys = galleryKeys(next);
      return next;
    });
  };

  if (article === null) {
    return <h1 className="font-display type-h1">Article introuvable</h1>;
  }
  if (article === undefined || form === null || viewer === undefined) {
    return (
      <p role="status" className="type-body text-muted-foreground">
        Chargement…
      </p>
    );
  }

  const categories = options?.categories ?? [];
  const parents = categories.filter((row) => !row.parentSlug);
  const children = categories.filter(
    (row) => row.parentSlug === form.categorySlug
  );
  const pending = (agent?.suggestions ?? []).filter(
    (item) => item.status === "pending"
  );
  const settled = (agent?.suggestions ?? []).filter(
    (item) => item.status !== "pending"
  );

  const published = article.status === "published";
  const gallery = galleryKeys(form);
  const choosePhoto = (index: number, key: string) => {
    if (key && key === gallery[index]) return;
    const next = editGallery(form, index, key);
    if (!next) {
      toast.info("Cette photo figure déjà dans l’article.");
      return;
    }
    update("galleryMediaKeys", next);
  };
  const checks = publicationChecks(form);
  if (pendingLink)
    checks.push({
      target: "sources",
      label: "Valider ou annuler le lien",
      ready: false,
    });
  if (
    !parents.some((c) => c.slug === form.categorySlug && c.allowed) ||
    (form.subCategorySlug &&
      !children.some((c) => c.slug === form.subCategorySlug)) ||
    !options?.authors.some((a) => a.slug === form.authorSlug)
  )
    checks.push({
      target: "publication",
      label: options ? "Rubrique et signature" : "Chargement des rubriques…",
      ready: false,
    });
  const missing = checks.filter((check) => !check.ready);
  const ready = missing.length === 0;
  const act = async (task: () => Promise<unknown>, success: string) => {
    if (acting.current || !online) return;
    acting.current = true;
    setBusy(true);
    setProblem("");
    try {
      await saveQueue.current;
      await task();
      toast.success(success);
    } catch (error) {
      setPreview(false);
      setProblem(humanError(error));
    } finally {
      acting.current = false;
      setBusy(false);
    }
  };

  const review = () => {
    if (!ready) {
      const first = document.getElementById(missing[0].target);
      first?.scrollIntoView({ block: "start" });
      const control =
        first?.querySelector<HTMLElement>(
          "input:not([hidden]), textarea, select"
        ) ?? first?.querySelector<HTMLElement>("button:not(:disabled)");
      control?.focus({ preventScroll: true });
      toast.info(
        "À compléter avant publication — " +
          missing.map((check) => check.label).join(", ")
      );
      return;
    }
    setPreview(true);
  };

  const confirmPublication = () => {
    if (!canPublish || busy || !ready || !online) return;
    void act(
      async () => {
        await persist(false, true);
        setPreview(false);
      },
      published ? "Article mis à jour en ligne." : "Article publié."
    );
  };

  return (
    <>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <Link
          href="/redaction/articles"
          className="inline-flex min-h-11 items-center type-small font-medium text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
        >
          ← Articles
        </Link>
        {article.origin === "partenaire" && <PartnerTag size="small" />}
        <StatusPill status={article.status} />
        {published && (
          <Link
            href={`/article/${article.slug}`}
            target="_blank"
            rel="noopener noreferrer"
            className="ms-auto inline-flex items-center gap-2 rounded-md type-small font-semibold touch-target hover:underline"
          >
            <ExternalLink aria-hidden="true" className="size-4" />
            Voir en ligne
          </Link>
        )}
      </div>
      <h1 className="sr-only">{form.title || "Sans titre"}</h1>
      <div className="sticky top-[env(safe-area-inset-top)] z-20 mt-2 bg-background py-2 lg:top-20">
        <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
          <ActionButton
            type="button"
            variant="outline"
            aria-haspopup="dialog"
            onClick={() => setPreview(true)}
            className="px-2 sm:px-4"
          >
            <Eye aria-hidden="true" className="hidden size-4 sm:inline" />
            Aperçu
          </ActionButton>
          {editable && !published && (
            <ActionButton
              type="button"
              variant="outline"
              className="px-2 sm:px-4"
              disabled={!online || busy || !dirty || pendingLink}
              onClick={() => act(() => persist(false), "Article enregistré.")}
            >
              <Save aria-hidden="true" className="hidden size-4 sm:inline" />
              Enregistrer
            </ActionButton>
          )}
          {canPublish && (
            <ActionButton
              type="button"
              className="ms-auto px-2 sm:px-4"
              disabled={
                !online || busy || (published && !dirty && !pendingLink)
              }
              aria-haspopup="dialog"
              onClick={review}
            >
              <Send aria-hidden="true" className="hidden size-4 sm:inline" />
              {published ? "Mettre à jour" : "Publier"}
            </ActionButton>
          )}
        </div>
        {problem ? (
          <p
            role="alert"
            className="mt-1 bg-destructive/10 p-2 type-small text-destructive"
          >
            {problem}
          </p>
        ) : (
          <p role="status" className="mt-1 px-1 text-xs text-muted-foreground">
            {!online ? (
              busy ? (
                "Connexion interrompue. Attendez la confirmation avant de quitter."
              ) : (
                "Hors ligne. Gardez cette page ouverte jusqu’à la reconnexion."
              )
            ) : busy ? (
              "Enregistrement en cours…"
            ) : !editable ? (
              "Lecture seule"
            ) : pendingLink ? (
              <a href="#sources" className="underline">
                Validez ou annulez le lien en attente
              </a>
            ) : dirty ? (
              manualSave ? (
                "Modifications non enregistrées"
              ) : (
                "Sauvegarde en attente…"
              )
            ) : (
              "Enregistré le " +
              formatDateTime(Math.max(savedAt, article.updatedAt))
            )}
            {article.status === "scheduled" &&
              " · Publication prévue le " + formatDateTime(article.publishedAt)}
          </p>
        )}
      </div>

      <ArticlePreview
        open={preview}
        onClose={() => {
          if (!busy) setPreview(false);
        }}
        confirmation={
          canPublish && ready && (!published || dirty)
            ? {
                label: published ? "Mettre en ligne" : "Publier maintenant",
                busy,
                offline: !online,
                onConfirm: confirmPublication,
              }
            : undefined
        }
        article={{
          title: form.title,
          dek: form.dek,
          body: form.body,
          heroMediaKey: form.heroMediaKey,
          galleryMediaKeys: form.galleryMediaKeys,
          keyPoints: form.keyPoints.split("\n").filter((line) => line.trim()),
          category: parents.find((row) => row.slug === form.categorySlug)?.name,
          resources: form.resources,
          author: options?.authors.find((row) => row.slug === form.authorSlug)
            ?.name,
          isPartner: article.origin === "partenaire",
        }}
      />

      <nav
        aria-label="Sections de l’article"
        className="mt-2 flex gap-x-4 overflow-x-auto whitespace-nowrap"
      >
        {[
          ...(editable && !published
            ? []
            : [
                ["contenu-article", "Contenu"],
                ["photo", "Photo"],
                ["corps", "Texte"],
              ]),
          ["sources", "Sources"],
          ["publication", "Rubrique et signature"],
          ["referencement", "Référencement"],
          ["suivi", "Versions et outils"],
        ].map(([section, label]) => (
          <a
            key={section}
            href={`#${section}`}
            className="inline-flex min-h-11 items-center type-small font-medium text-accent underline-offset-4 hover:underline"
          >
            {label}
          </a>
        ))}
      </nav>

      {editable && !published && (
        <nav
          aria-label="Préparation de la publication"
          className="mb-3 flex items-center gap-x-3 overflow-x-auto bg-surface-muted px-3 type-small whitespace-nowrap"
        >
          <span className="font-semibold">
            {ready ? "Prêt pour la relecture" : "Avant de publier"}
          </span>
          {checks.map(({ target, label, ready: complete }) => (
            <a
              key={target}
              href={`#${target}`}
              className="inline-flex min-h-11 items-center gap-1 underline-offset-4 hover:underline"
            >
              {complete ? (
                <Check
                  aria-hidden="true"
                  className="size-4 text-success-token"
                />
              ) : (
                <span
                  aria-hidden="true"
                  className="size-3 rounded-full border border-border-strong"
                />
              )}
              <span className="sr-only">
                {complete ? "Renseigné" : "À compléter"} ·{" "}
              </span>
              {label}
            </a>
          ))}
        </nav>
      )}

      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(16rem,21rem)] xl:gap-8">
        <fieldset
          disabled={busy || !editable}
          className="grid min-w-0 grid-cols-1 gap-5"
        >
          <legend className="sr-only">Modifier l’article</legend>
          <section
            id="contenu-article"
            className="scroll-mt-36 rounded-lg border border-border bg-card p-4 sm:p-6 lg:scroll-mt-48"
          >
            <h2 className="font-display type-h2">Contenu</h2>
            <div className="mt-4 grid gap-5">
              <div id="titre" className="scroll-mt-36 lg:scroll-mt-48">
                <TextField
                  label="Titre"
                  value={form.title}
                  onChange={(event) => update("title", event.target.value)}
                />
              </div>
              <div
                id="photo"
                className="grid min-w-0 scroll-mt-36 gap-2 lg:scroll-mt-48"
              >
                <MediaPicker
                  label="Photo de couverture"
                  value={form.heroMediaKey}
                  onChange={(key) => update("heroMediaKey", key)}
                />
                {!form.heroMediaKey && (
                  <p className="type-small text-muted-foreground">
                    Sans couverture, la première photo disponible de l’article
                    sert au partage.
                  </p>
                )}
              </div>
              <details
                className="group min-w-0 rounded-lg border border-border px-3"
                onToggle={(event) => setGalleryOpen(event.currentTarget.open)}
              >
                <summary className="flex min-h-11 cursor-pointer list-none flex-wrap items-center gap-2 type-small font-semibold [&::-webkit-details-marker]:hidden">
                  <Images className="size-4" aria-hidden="true" />
                  Galerie photos
                  <span className="font-normal text-muted-foreground">
                    {gallery.length ? `(${gallery.length})` : "Facultatif"}
                  </span>
                  <ChevronDown
                    aria-hidden="true"
                    className="ms-auto size-4 group-open:rotate-180"
                  />
                </summary>
                {galleryOpen && (
                  <div className="grid min-w-0 grid-cols-1 gap-4 pb-4">
                    <p className="type-small text-muted-foreground">
                      Les photos apparaissent après le texte, dans l’ordre
                      choisi. Sans couverture, la première photo ouvre
                      l’article.
                    </p>
                    {gallery.map((key, index) => (
                      <div key={key} className="grid min-w-0 grid-cols-1 gap-1">
                        <MediaPicker
                          label={`Photo ${index + 1}`}
                          value={key}
                          onChange={(replacement) =>
                            choosePhoto(index, replacement)
                          }
                        />
                        {gallery.length > 1 && (
                          <div className="flex flex-wrap justify-end gap-2">
                            <ActionButton
                              type="button"
                              variant="ghost"
                              className="px-2"
                              aria-label={`Monter la photo ${index + 1}`}
                              disabled={index === 0}
                              onClick={() =>
                                update(
                                  "galleryMediaKeys",
                                  movePhoto(gallery, index, -1)
                                )
                              }
                            >
                              <ArrowUp className="size-4" aria-hidden="true" />{" "}
                              Monter
                            </ActionButton>
                            <ActionButton
                              type="button"
                              variant="ghost"
                              className="px-2"
                              aria-label={`Descendre la photo ${index + 1}`}
                              disabled={index === gallery.length - 1}
                              onClick={() =>
                                update(
                                  "galleryMediaKeys",
                                  movePhoto(gallery, index, 1)
                                )
                              }
                            >
                              <ArrowDown
                                className="size-4"
                                aria-hidden="true"
                              />{" "}
                              Descendre
                            </ActionButton>
                          </div>
                        )}
                      </div>
                    ))}
                    {editable && (
                      <MediaPicker
                        label="Ajouter une photo à la galerie"
                        value=""
                        allowNone={false}
                        onChange={(key) => choosePhoto(gallery.length, key)}
                      />
                    )}
                  </div>
                )}
              </details>
              <div id="chapo" className="scroll-mt-36 lg:scroll-mt-48">
                <TextAreaField
                  label="Chapô"
                  placeholder="Résumez l’information principale en quelques phrases."
                  value={form.dek}
                  onChange={(event) => update("dek", event.target.value)}
                />
              </div>
              <div id="corps" className="scroll-mt-36 lg:scroll-mt-48">
                <p className="mb-2 type-small font-medium">
                  Texte de l’article{" "}
                  <span className="font-normal text-muted-foreground">
                    · 200 caractères minimum
                  </span>
                </p>
                <Editor
                  blocks={form.body}
                  onChange={(blocks) => update("body", blocks)}
                />
              </div>
              <ResourceEditor
                onPendingChange={setPendingLink}
                value={form.resources}
                onChange={(v) => update("resources", v)}
              />
              <TextAreaField
                label="L'essentiel en trois points"
                hint="Un point par ligne."
                value={form.keyPoints}
                onChange={(event) => update("keyPoints", event.target.value)}
              />
            </div>
          </section>

          <section
            id="publication"
            className="scroll-mt-36 rounded-lg border border-border bg-card p-4 sm:p-6 lg:scroll-mt-48"
          >
            <h2 className="font-display type-h2">Rubrique et signature</h2>
            <div className="mt-4 grid gap-5 sm:grid-cols-2">
              <SelectField
                label="Rubrique"
                value={form.categorySlug}
                onChange={(event) => {
                  update("categorySlug", event.target.value);
                  update("subCategorySlug", "");
                }}
                options={parents.map((row) => ({
                  value: row.slug,
                  label: row.allowed
                    ? row.name
                    : `${row.name} (hors périmètre)`,
                  disabled: !row.allowed,
                }))}
              />
              <SelectField
                label="Sous-rubrique"
                value={form.subCategorySlug}
                onChange={(event) =>
                  update("subCategorySlug", event.target.value)
                }
                options={[
                  { value: "", label: "— aucune" },
                  ...children.map((row) => ({
                    value: row.slug,
                    label: row.name,
                  })),
                ]}
              />
              <div>
                <SelectField
                  label="Signature"
                  value={form.authorSlug}
                  onChange={(event) => update("authorSlug", event.target.value)}
                  options={(options?.authors ?? []).map((row) => ({
                    value: row.slug,
                    label: row.name,
                  }))}
                />
                {permissions.includes("settings:manage") && (
                  <Link
                    className="inline-block py-2 text-sm underline"
                    target="_blank"
                    rel="noopener"
                    href="/redaction/reglages#signatures"
                  >
                    Ajouter ou renommer une signature ↗
                  </Link>
                )}
              </div>
              <SelectField
                label="Mise en avant"
                value={form.feature}
                onChange={(event) =>
                  update(
                    "feature",
                    event.target.value as "lead" | "top" | "dossier" | "none"
                  )
                }
                options={[
                  { value: "none", label: "Aucune" },
                  { value: "lead", label: "Article principal" },
                  { value: "top", label: "À la une" },
                  { value: "dossier", label: "Dossier" },
                ]}
              />
              <TextField
                label="Étiquettes"
                hint="Séparées par des virgules."
                value={form.tags}
                onChange={(event) => update("tags", event.target.value)}
              />
            </div>
          </section>

          <section
            id="referencement"
            className="scroll-mt-36 rounded-lg border border-border bg-card p-4 sm:p-6 lg:scroll-mt-48"
          >
            <h2 className="font-display type-h2">Référencement</h2>
            <div className="mt-4 grid gap-5">
              <TextField
                label="Adresse de l’article"
                spellCheck={false}
                hint="Si l’article est déjà en ligne, conservez cette adresse pour préserver les liens partagés."
                value={form.slug}
                onChange={(event) => update("slug", event.target.value)}
              />
              <TextField
                label="Titre de référencement"
                hint="Facultatif, remplace le titre dans l'onglet et les moteurs."
                value={form.seoTitle}
                onChange={(event) => update("seoTitle", event.target.value)}
              />
              <TextAreaField
                label="Méta-description"
                hint="155 caractères environ."
                value={form.seoDescription}
                onChange={(event) =>
                  update("seoDescription", event.target.value)
                }
              />
              <TextField
                label="Mots-clés"
                hint="Séparés par des virgules."
                value={form.seoKeywords}
                onChange={(event) => update("seoKeywords", event.target.value)}
              />
            </div>
          </section>
        </fieldset>

        <aside
          id="suivi"
          className="grid min-w-0 scroll-mt-36 content-start gap-6 lg:scroll-mt-48"
        >
          <details className="group rounded-lg border border-border bg-card p-4">
            <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 type-body font-semibold [&::-webkit-details-marker]:hidden">
              <Sparkles
                aria-hidden="true"
                className="size-5 text-gold-600 dark:text-gold-400"
              />
              Aide à la rédaction {pending.length > 0 && `(${pending.length})`}
              <ChevronDown
                aria-hidden="true"
                className="ms-auto size-4 group-open:rotate-180"
              />
            </summary>
            <p className="mt-1 type-small text-muted-foreground">
              {dirty
                ? "Enregistrez vos modifications pour utiliser ces outils."
                : "Les suggestions portent sur la dernière version enregistrée."}
            </p>
            <fieldset
              disabled={
                busy ||
                dirty ||
                !editable ||
                !permissions.includes("agents:run")
              }
              className="min-w-0 disabled:opacity-60"
            >
              <div className="mt-3 grid gap-2">
                {EDITOR_AGENTS.map((entry) => (
                  <button
                    key={entry.key}
                    type="button"
                    disabled={busy || !editable}
                    onClick={() =>
                      act(async () => {
                        await runAgent({ articleId, agent: entry.key });
                      }, `Agent ${entry.label} lancé.`)
                    }
                    className="rounded-md border border-border p-2 text-start type-small hover:bg-surface-muted disabled:opacity-50"
                  >
                    <span className="font-semibold">{entry.label}</span>
                    <span className="block text-muted-foreground">
                      {entry.hint}
                    </span>
                  </button>
                ))}
                <button
                  type="button"
                  disabled={busy || !editable}
                  onClick={() =>
                    act(async () => {
                      await transcribe({ articleId });
                    }, "Transcription programmée (traitement différé).")
                  }
                  className="rounded-md border border-border p-2 text-start type-small hover:bg-surface-muted disabled:opacity-50"
                >
                  <span className="font-semibold">
                    Transcription d&apos;interview
                  </span>
                  <span className="block text-muted-foreground">
                    Passe le corps en texte horodaté puis en trame
                    questions/réponses. Traitement différé par
                    l&apos;ordonnanceur.
                  </span>
                </button>
              </div>
              <section className="mt-5">
                <h2 className="font-display type-h3">
                  Propositions ({pending.length})
                </h2>
                <div className="mt-3 grid gap-3">
                  {pending.length === 0 && (
                    <p className="type-small text-muted-foreground">
                      Aucune proposition en attente.
                    </p>
                  )}
                  {pending.map((item) => (
                    <AgentSuggestionCard key={item._id} suggestion={item} />
                  ))}
                </div>
                {settled.length > 0 && (
                  <details className="mt-4">
                    <summary className="cursor-pointer type-small text-muted-foreground">
                      Propositions déjà tranchées ({settled.length})
                    </summary>
                    <div className="mt-3 grid gap-3">
                      {settled.map((item) => (
                        <AgentSuggestionCard key={item._id} suggestion={item} />
                      ))}
                    </div>
                  </details>
                )}
              </section>
            </fieldset>
          </details>

          <details className="group rounded-lg border border-border bg-card p-4">
            <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 type-body font-semibold [&::-webkit-details-marker]:hidden">
              <History aria-hidden="true" className="size-5" />
              Versions {versions && `(${versions.length})`}
              <ChevronDown
                aria-hidden="true"
                className="ms-auto size-4 group-open:rotate-180"
              />
            </summary>
            {dirty && (
              <p className="type-small text-muted-foreground">
                Enregistrez avant de restaurer une version.
              </p>
            )}
            <ul className="mt-3 grid gap-2">
              {(versions ?? []).length === 0 && (
                <li className="type-small text-muted-foreground">
                  Aucune version antérieure.
                </li>
              )}
              {(versions ?? []).map((version) => (
                <li
                  key={version._id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border p-2"
                >
                  <div className="min-w-0">
                    <p className="type-small font-medium">{version.label}</p>
                    <p className="type-small text-muted-foreground">
                      {version.authorName} · {formatDateTime(version.at)}
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={
                      !online || busy || !editable || dirty || pendingLink
                    }
                    onClick={() => {
                      if (
                        !window.confirm(
                          manualSave
                            ? "Restaurer le texte et les photos enregistrées avec cette version ? La modification s’appliquera directement à l’édition publiée ou programmée."
                            : "Restaurer le texte et les photos enregistrées avec cette version dans le brouillon ?"
                        )
                      )
                        return;
                      void act(async () => {
                        await restore({ id: version._id });
                        setSavedAt(0);
                      }, "Version restaurée.");
                    }}
                    className="inline-flex min-h-11 items-center gap-1 rounded-md border border-border px-2 py-1 type-small hover:bg-surface-muted disabled:opacity-50"
                  >
                    <Undo2 aria-hidden="true" className="size-3.5" />
                    Restaurer
                  </button>
                </li>
              ))}
            </ul>
          </details>
          {canPublish && (
            <section className="flex flex-wrap gap-2">
              {article.status === "published" ? (
                <ActionButton
                  type="button"
                  variant="outline"
                  disabled={!online || busy || dirty || pendingLink}
                  onClick={() => {
                    if (
                      !window.confirm(
                        "Retirer cet article du journal et le repasser en brouillon ?"
                      )
                    )
                      return;
                    void act(
                      () => setStatus({ id: articleId, status: "draft" }),
                      "Article dépublié."
                    );
                  }}
                >
                  Dépublier
                </ActionButton>
              ) : (
                <ActionButton
                  type="button"
                  variant="destructive"
                  disabled={!online || busy || dirty || pendingLink}
                  onClick={() => {
                    if (
                      !window.confirm("Supprimer définitivement cet article ?")
                    )
                      return;
                    void act(async () => {
                      await remove({ id: articleId });
                      router.push("/redaction/articles");
                    }, "Article supprimé.");
                  }}
                >
                  <Trash2 aria-hidden="true" className="size-4" />
                  Supprimer
                </ActionButton>
              )}
            </section>
          )}
        </aside>
      </div>
    </>
  );
}
