import { v } from "convex/values";
import {
  internalMutation,
  internalQuery,
  mutation,
  query,
} from "./_generated/server";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import {
  accessError,
  PERMISSIONS,
  requirePermission,
  type Viewer,
} from "./model/access";
import { insertArticle, patchArticle } from "./model/articleWrites";
import { recordAudit } from "./model/audit";
import { agentKey, AGENTS, AGENT_MODELS } from "./model/agents";
import type { Block } from "./model/content";
import { mediaDerivedFields, syncArticleMedia } from "./model/media";
import { readingMinutes, searchText, slugify, periodOf } from "./model/text";
import {
  parseLead,
  sourceAsLink,
  WATCH_DOMAINS,
  WATCH_ROUND_UP,
  WATCH_TARGET_ID,
} from "./model/watch";

/**
 * Agent journal, suggestions and their fate — CDC §4.6.
 *
 * The guard rails live here, not in a document:
 *
 *  - **An agent proposes, a human disposes.** Nothing in this file writes a
 *    field on its own. `decide` is the only path from a suggestion to the
 *    content, and it needs a signed-in editor.
 *  - **A rejected suggestion is never re-applied.** Each proposal carries a
 *    fingerprint of (field, value); `pendingFingerprints` filters out
 *    anything already refused for the same target, so a later run cannot
 *    silently put it back.
 *  - **Monthly cap with warning and stop.** `budgetState` is consulted
 *    before every run and returns `stopped` once the cap is reached.
 *  - **Individual switch.** `agentEnabled` is read on the way in.
 *  - **A watch lead is not an article.** Retaining one opens a *draft* that
 *    begins with the note and its sources; a journalist verifies and writes.
 *    A lead the newsroom has already seen — kept, retained or rejected — is
 *    never proposed again, whatever the wording of the next run.
 */

const targetType = v.union(
  v.literal("article"),
  v.literal("submission"),
  v.literal("media"),
  v.literal("newsletter"),
  v.literal("veille")
);

const runShape = v.object({
  _id: v.id("agentRuns"),
  agentKey: agentKey,
  agentName: v.string(),
  status: v.string(),
  mode: v.string(),
  model: v.string(),
  targetType: v.string(),
  targetId: v.string(),
  targetLabel: v.string(),
  summary: v.string(),
  error: v.optional(v.string()),
  inputTokens: v.number(),
  outputTokens: v.number(),
  costMicros: v.number(),
  triggeredBy: v.string(),
  createdAt: v.number(),
  finishedAt: v.optional(v.number()),
});

const suggestionShape = v.object({
  _id: v.id("agentSuggestions"),
  runId: v.id("agentRuns"),
  agentKey: agentKey,
  agentName: v.string(),
  mode: v.string(),
  field: v.string(),
  label: v.string(),
  rationale: v.string(),
  current: v.optional(v.string()),
  proposed: v.string(),
  status: v.string(),
  decidedBy: v.optional(v.string()),
  decidedAt: v.optional(v.number()),
  createdAt: v.number(),
  /** False for advisory output (moderation card, social copy, transcript). */
  applies: v.boolean(),
  /** The draft a retained watch lead opened. */
  draftId: v.optional(v.id("articles")),
});

/** Fields that actually write something when accepted. */
const APPLIES = new Set([
  "title",
  "dek",
  "seo.slug",
  "seo.description",
  "seo.keywords",
  "alt",
  "caption",
  "interview",
  // Retenir une piste de veille ouvre un brouillon.
  "veille.piste",
]);

const isApplicable = (field: string): boolean =>
  APPLIES.has(field) || field.startsWith("body.");

/** FNV-1a, 32 bits. Enough to recognise "the same suggestion again". */
export function fingerprint(field: string, proposed: string): string {
  let hash = 0x811c9dc5;
  const input = `${field}\u0000${proposed}`;
  for (let index = 0; index < input.length; index += 1) {
    hash ^= input.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, "0");
}

/* -------------------------------------------------------------------------
   Reads
   ------------------------------------------------------------------------- */

export const forTarget = query({
  args: { targetType, targetId: v.string() },
  returns: v.object({
    runs: v.array(runShape),
    suggestions: v.array(suggestionShape),
  }),
  handler: async (ctx, args) => {
    await requirePermission(ctx, PERMISSIONS.newsroom);
    const runs = await ctx.db
      .query("agentRuns")
      .withIndex("by_target", (q) =>
        q.eq("targetType", args.targetType).eq("targetId", args.targetId)
      )
      .order("desc")
      .take(20);
    const modeOf = new Map(runs.map((run) => [run._id, run.mode]));

    const suggestions = (
      await ctx.db
        .query("agentSuggestions")
        .withIndex("by_target", (q) =>
          q.eq("targetType", args.targetType).eq("targetId", args.targetId)
        )
        .collect()
    ).sort((a, b) => b.createdAt - a.createdAt);

    return {
      runs: runs.map((run) => ({
        _id: run._id,
        agentKey: run.agentKey,
        agentName: AGENTS[run.agentKey].name,
        status: run.status,
        mode: run.mode,
        model: run.model,
        targetType: run.targetType,
        targetId: run.targetId,
        targetLabel: run.targetLabel,
        summary: run.summary,
        error: run.error,
        inputTokens: run.inputTokens,
        outputTokens: run.outputTokens,
        costMicros: run.costMicros,
        triggeredBy: run.triggeredBy,
        createdAt: run.createdAt,
        finishedAt: run.finishedAt,
      })),
      suggestions: suggestions.map((row) => ({
        _id: row._id,
        runId: row.runId,
        agentKey: row.agentKey,
        agentName: AGENTS[row.agentKey].name,
        mode: modeOf.get(row.runId) ?? "simulated",
        field: row.field,
        label: row.label,
        rationale: row.rationale,
        current: row.current,
        proposed: row.proposed,
        status: row.status,
        decidedBy: row.decidedBy,
        decidedAt: row.decidedAt,
        createdAt: row.createdAt,
        applies: isApplicable(row.field),
        draftId: row.draftId,
      })),
    };
  },
});

export const journal = query({
  args: { agent: v.optional(agentKey), limit: v.optional(v.number()) },
  returns: v.array(runShape),
  handler: async (ctx, { agent, limit }) => {
    await requirePermission(ctx, PERMISSIONS.newsroom);
    const take = Math.min(limit ?? 60, 300);
    const runs = agent
      ? await ctx.db
          .query("agentRuns")
          .withIndex("by_agent", (q) => q.eq("agentKey", agent))
          .order("desc")
          .take(take)
      : await ctx.db
          .query("agentRuns")
          .withIndex("by_created")
          .order("desc")
          .take(take);
    return runs.map((run) => ({
      _id: run._id,
      agentKey: run.agentKey,
      agentName: AGENTS[run.agentKey].name,
      status: run.status,
      mode: run.mode,
      model: run.model,
      targetType: run.targetType,
      targetId: run.targetId,
      targetLabel: run.targetLabel,
      summary: run.summary,
      error: run.error,
      inputTokens: run.inputTokens,
      outputTokens: run.outputTokens,
      costMicros: run.costMicros,
      triggeredBy: run.triggeredBy,
      createdAt: run.createdAt,
      finishedAt: run.finishedAt,
    }));
  },
});

export const run = query({
  args: { id: v.id("agentRuns") },
  returns: v.union(
    v.object({
      run: runShape,
      suggestions: v.array(suggestionShape),
    }),
    v.null()
  ),
  handler: async (ctx, { id }) => {
    await requirePermission(ctx, PERMISSIONS.newsroom);
    const row = await ctx.db.get(id);
    if (!row) return null;
    const suggestions = await ctx.db
      .query("agentSuggestions")
      .withIndex("by_run", (q) => q.eq("runId", id))
      .collect();
    return {
      run: {
        _id: row._id,
        agentKey: row.agentKey,
        agentName: AGENTS[row.agentKey].name,
        status: row.status,
        mode: row.mode,
        model: row.model,
        targetType: row.targetType,
        targetId: row.targetId,
        targetLabel: row.targetLabel,
        summary: row.summary,
        error: row.error,
        inputTokens: row.inputTokens,
        outputTokens: row.outputTokens,
        costMicros: row.costMicros,
        triggeredBy: row.triggeredBy,
        createdAt: row.createdAt,
        finishedAt: row.finishedAt,
      },
      suggestions: suggestions.map((item) => ({
        _id: item._id,
        runId: item.runId,
        agentKey: item.agentKey,
        agentName: AGENTS[item.agentKey].name,
        mode: row.mode,
        field: item.field,
        label: item.label,
        rationale: item.rationale,
        current: item.current,
        proposed: item.proposed,
        status: item.status,
        decidedBy: item.decidedBy,
        decidedAt: item.decidedAt,
        createdAt: item.createdAt,
        applies: isApplicable(item.field),
        draftId: item.draftId,
      })),
    };
  },
});

/* -------------------------------------------------------------------------
   The watch board — agent 8
   ------------------------------------------------------------------------- */

const leadShape = v.object({
  _id: v.id("agentSuggestions"),
  runId: v.id("agentRuns"),
  agentKey: agentKey,
  agentName: v.string(),
  mode: v.string(),
  /** « Veille — Politique », as the run was labelled. */
  domain: v.string(),
  field: v.string(),
  label: v.string(),
  rationale: v.string(),
  proposed: v.string(),
  status: v.string(),
  decidedBy: v.optional(v.string()),
  decidedAt: v.optional(v.number()),
  createdAt: v.number(),
  applies: v.boolean(),
  draftId: v.optional(v.id("articles")),
});

/**
 * What the watch has brought back: the leads waiting for a decision, the
 * ones the newsroom retained and is still writing, and the last run — so an
 * empty board can say whether nothing was found or nothing was looked for.
 *
 * A retained lead stays on the board as long as its draft is being written.
 * Once the draft is published — or deleted — the lead has done its job and
 * leaves the board; it remains in the journal of runs.
 *
 * Read through the status index, bounded: the rejected leads, which only
 * accumulate, are never loaded.
 */
export const watchBoard = query({
  args: {},
  returns: v.object({
    domains: v.array(
      v.object({ key: v.string(), label: v.string(), focus: v.string() })
    ),
    pending: v.array(leadShape),
    retained: v.array(leadShape),
    lastRun: v.union(runShape, v.null()),
  }),
  handler: async (ctx) => {
    await requirePermission(ctx, PERMISSIONS.newsroom);

    const withStatus = (status: "pending" | "accepted", count: number) =>
      ctx.db
        .query("agentSuggestions")
        .withIndex("by_target", (q) =>
          q
            .eq("targetType", "veille")
            .eq("targetId", WATCH_TARGET_ID)
            .eq("status", status)
        )
        .order("desc")
        .take(count);

    const [pending, accepted, lastRun] = await Promise.all([
      withStatus("pending", 40),
      withStatus("accepted", 30),
      ctx.db
        .query("agentRuns")
        .withIndex("by_agent", (q) => q.eq("agentKey", "veille"))
        .order("desc")
        .first(),
    ]);

    const retained: Doc<"agentSuggestions">[] = [];
    for (const row of accepted) {
      if (retained.length === 12) break;
      // Les notes hors ligne n'ouvrent pas de brouillon : une fois « notées »,
      // elles n'ont plus rien à faire sur le tableau.
      if (!row.draftId) continue;
      const draft = await ctx.db.get(row.draftId);
      if (draft && draft.status !== "published") retained.push(row);
    }

    const runs = new Map<Id<"agentRuns">, Doc<"agentRuns"> | null>();
    for (const row of [...pending, ...retained]) {
      if (!runs.has(row.runId))
        runs.set(row.runId, await ctx.db.get(row.runId));
    }
    const lead = (row: Doc<"agentSuggestions">) => {
      const run = runs.get(row.runId);
      return {
        _id: row._id,
        runId: row.runId,
        agentKey: row.agentKey,
        agentName: AGENTS[row.agentKey].name,
        mode: run?.mode ?? "simulated",
        domain: run?.targetLabel ?? "Veille",
        field: row.field,
        label: row.label,
        rationale: row.rationale,
        proposed: row.proposed,
        status: row.status,
        decidedBy: row.decidedBy,
        decidedAt: row.decidedAt,
        createdAt: row.createdAt,
        applies: isApplicable(row.field),
        draftId: row.draftId,
      };
    };

    return {
      domains: [WATCH_ROUND_UP, ...WATCH_DOMAINS].map((domain) => ({
        key: domain.key,
        label: domain.label,
        focus: domain.focus,
      })),
      pending: pending.map(lead),
      retained: retained.map(lead),
      lastRun: lastRun
        ? {
            _id: lastRun._id,
            agentKey: lastRun.agentKey,
            agentName: AGENTS[lastRun.agentKey].name,
            status: lastRun.status,
            mode: lastRun.mode,
            model: lastRun.model,
            targetType: lastRun.targetType,
            targetId: lastRun.targetId,
            targetLabel: lastRun.targetLabel,
            summary: lastRun.summary,
            error: lastRun.error,
            inputTokens: lastRun.inputTokens,
            outputTokens: lastRun.outputTokens,
            costMicros: lastRun.costMicros,
            triggeredBy: lastRun.triggeredBy,
            createdAt: lastRun.createdAt,
            finishedAt: lastRun.finishedAt,
          }
        : null,
    };
  },
});

/* -------------------------------------------------------------------------
   Decision — the human half
   ------------------------------------------------------------------------- */

export const decide = mutation({
  args: {
    id: v.id("agentSuggestions"),
    accept: v.boolean(),
  },
  returns: v.object({
    applied: v.boolean(),
    message: v.string(),
    /** The draft opened by a retained watch lead. */
    draftId: v.optional(v.id("articles")),
  }),
  handler: async (ctx, { id, accept }) => {
    const viewer = await requirePermission(ctx, PERMISSIONS.agentsRun);
    const suggestion = await ctx.db.get(id);
    if (!suggestion) throw accessError("FORBIDDEN");
    if (suggestion.status !== "pending") {
      return {
        applied: false,
        message: "Cette proposition a déjà été tranchée.",
      };
    }

    // Une piste de veille retenue ouvre un brouillon. Il est créé AVANT que
    // la piste soit marquée : si le compte n'a pas le droit d'écrire dans la
    // rubrique, l'appel échoue et la piste reste à trancher par quelqu'un
    // d'autre, au lieu d'être « retenue » sans qu'aucun brouillon n'existe.
    if (accept && suggestion.field === "veille.piste") {
      const draft = await openDraftFromLead(ctx, viewer, suggestion);
      if ("blocked" in draft) return { applied: false, message: draft.blocked };
      await ctx.db.patch(id, {
        status: "accepted",
        decidedBy: viewer.name,
        decidedAt: Date.now(),
        draftId: draft.articleId,
      });
      await recordAudit(
        ctx,
        viewer,
        "agent.suggestion_accepted",
        suggestion.targetType,
        suggestion.targetId,
        `${AGENTS[suggestion.agentKey].name} · ${suggestion.label}`
      );
      return {
        applied: true,
        message: `Piste retenue : brouillon ouvert dans « ${draft.sectionName} ». À vérifier et à écrire.`,
        draftId: draft.articleId,
      };
    }

    // A suggestion can only edit a current draft within the editor's scope.
    // Live and scheduled changes must go through the article preview.
    if (accept && suggestion.targetType === "article") {
      const article = await ctx.db.get(suggestion.targetId as Id<"articles">);
      const allowed = viewer.profile.sectionSlugs ?? [];
      if (
        !article ||
        !viewer.role.permissions.includes(PERMISSIONS.articlesWrite) ||
        (viewer.role.slug !== "administrateur" &&
          allowed.length &&
          !allowed.includes(article.categorySlug))
      ) {
        throw accessError("FORBIDDEN");
      }
      if (article.status === "published" || article.status === "scheduled") {
        return {
          applied: false,
          message:
            "Modifiez cet article dans l’éditeur pour valider la mise à jour avant diffusion.",
        };
      }
      if (article.updatedAt > suggestion.createdAt) {
        return {
          applied: false,
          message:
            "Le texte a changé depuis cette proposition. Relancez la relecture.",
        };
      }
      if (
        suggestion.field === "interview" &&
        article.body.some(
          (block) => block.type === "image" || block.type === "video"
        )
      ) {
        return {
          applied: false,
          message:
            "Reportez les questions dans l’éditeur pour conserver les illustrations.",
        };
      }
    }

    await ctx.db.patch(id, {
      status: accept ? "accepted" : "rejected",
      decidedBy: viewer.name,
      decidedAt: Date.now(),
    });

    await recordAudit(
      ctx,
      viewer,
      accept ? "agent.suggestion_accepted" : "agent.suggestion_rejected",
      suggestion.targetType,
      suggestion.targetId,
      `${AGENTS[suggestion.agentKey].name} · ${suggestion.label}`
    );

    // La veille parle de pistes et de notes, pas de champs à modifier : ses
    // messages le disent, au lieu d'emprunter ceux de la relecture.
    const isWatch = suggestion.agentKey === "veille";
    const isLead = suggestion.field === "veille.piste";

    if (!accept) {
      return {
        applied: false,
        message: !isWatch
          ? "Proposition rejetée. Elle ne sera pas re-proposée pour ce contenu."
          : isLead
            ? "Piste écartée. La veille ne la proposera plus."
            : "Note écartée.",
      };
    }

    if (isWatch) return { applied: false, message: "Note classée." };

    const applied = await apply(ctx, suggestion);
    return {
      applied,
      message: applied
        ? "Proposition appliquée."
        : "Proposition retenue. Elle est consignée : ce champ n'est pas modifiable automatiquement.",
    };
  },
});

/**
 * Puts a discarded watch entry back on the board.
 *
 * « Écarter » is one tap, and a discarded lead never comes back: the next
 * watch recognises its fingerprint and skips it. A slip of the finger would
 * therefore lose a story for good. This is the undo the board offers right
 * after the decision, and it is limited to what it is for: an entry of the
 * watch, discarded. A retained lead is not reopened — its draft exists and
 * belongs to the newsroom — and the suggestions of the other agents keep
 * their rule: rejected once, never proposed again.
 */
export const reopen = mutation({
  args: { id: v.id("agentSuggestions") },
  returns: v.object({ reopened: v.boolean(), message: v.string() }),
  handler: async (ctx, { id }) => {
    const viewer = await requirePermission(ctx, PERMISSIONS.agentsRun);
    const suggestion = await ctx.db.get(id);
    if (!suggestion) throw accessError("FORBIDDEN");
    if (suggestion.agentKey !== "veille" || suggestion.status !== "rejected") {
      return {
        reopened: false,
        message:
          "Seule une piste de veille écartée peut être remise à trancher.",
      };
    }

    await ctx.db.patch(id, {
      status: "pending",
      decidedBy: undefined,
      decidedAt: undefined,
    });
    await recordAudit(
      ctx,
      viewer,
      "agent.suggestion_reopened",
      suggestion.targetType,
      suggestion.targetId,
      `${AGENTS.veille.name} · ${suggestion.label}`
    );
    return { reopened: true, message: "Piste remise à trancher." };
  },
});

/**
 * Writes an accepted suggestion into the content.
 *
 * Returns `false` for advisory output — the moderation card, the social
 * copy, the internal-linking list. Accepting those records that the
 * newsroom used them; there is no field to overwrite, and inventing one
 * would be worse than saying so.
 */
async function apply(
  ctx: MutationCtx,
  suggestion: Doc<"agentSuggestions">
): Promise<boolean> {
  const { field, proposed } = suggestion;

  if (suggestion.targetType === "media") {
    const media = await ctx.db.get(suggestion.targetId as Id<"media">);
    if (!media) return false;
    if (field !== "alt" && field !== "caption") return false;
    const alt = field === "alt" ? proposed.trim() : media.alt;
    const caption = field === "caption" ? proposed.trim() : media.caption;
    await ctx.db.patch(media._id, {
      alt,
      caption,
      ...mediaDerivedFields({ ...media, alt, caption }),
    });
    return true;
  }

  if (suggestion.targetType !== "article") return false;

  const article = await ctx.db.get(suggestion.targetId as Id<"articles">);
  if (!article) return false;

  let title = article.title;
  let dek = article.dek;
  let body = [...article.body];
  const seo = { ...article.seo };
  let tags = article.tags;
  let slug = article.slug;

  if (field === "title") {
    title = proposed.trim();
  } else if (field === "dek") {
    dek = proposed.trim();
  } else if (field.startsWith("body.")) {
    const index = Number(field.slice(5));
    const block = body[index];
    if (!block) return false;
    if (
      block.type === "paragraph" ||
      block.type === "heading" ||
      block.type === "quote"
    ) {
      body[index] = { ...block, text: proposed };
    } else if (block.type === "list") {
      body[index] = { ...block, items: proposed.split(" · ") };
    } else {
      return false;
    }
  } else if (field === "seo.slug") {
    const candidate = slugify(proposed);
    const clash = await ctx.db
      .query("articles")
      .withIndex("by_slug", (q) => q.eq("slug", candidate))
      .unique();
    if (clash && clash._id !== article._id) return false;
    slug = candidate;
  } else if (field === "seo.description") {
    seo.description = proposed.trim();
  } else if (field === "seo.keywords") {
    const words = proposed
      .split(/[,\n]/)
      .map((word) => word.trim())
      .filter(Boolean);
    seo.keywords = words;
    tags = words;
  } else if (field === "interview") {
    // La trame questions/réponses remplace le corps : c'est bien un acte
    // éditorial, validé bloc par bloc en amont par l'humain qui accepte.
    body = proposed
      .split(/\n{2,}/)
      .map((part) => part.trim())
      .filter(Boolean)
      .map((text) => ({ type: "paragraph" as const, text }));
  } else {
    return false;
  }

  await patchArticle(ctx, article, {
    title,
    slug,
    dek,
    body,
    seo,
    tags,
    readingMinutes: readingMinutes(title, dek, body),
    searchText: searchText(title, dek, tags, body),
    updatedAt: Date.now(),
  });
  // Maintenir les références des illustrations après toute modification.
  await syncArticleMedia(ctx, article._id);
  return true;
}

/**
 * Opens the draft of a retained watch lead.
 *
 * The draft is a starting point, and says so in its first line: the note of
 * the agent, why it matters now, and the pages to read — as links, so the
 * journalist goes to the source before writing a word. It is created in the
 * `draft` status like any other, under the signature of the account that
 * retained the lead when it has one.
 */
async function openDraftFromLead(
  ctx: MutationCtx,
  viewer: Viewer,
  suggestion: Doc<"agentSuggestions">
): Promise<
  { articleId: Id<"articles">; sectionName: string } | { blocked: string }
> {
  if (!viewer.role.permissions.includes(PERMISSIONS.articlesWrite)) {
    throw accessError("FORBIDDEN");
  }

  const lead = parseLead(suggestion.label, suggestion.proposed);
  const section = await ctx.db
    .query("categories")
    .withIndex("by_slug", (q) => q.eq("slug", lead.rubrique))
    .unique();
  if (!section) {
    return {
      blocked:
        "La rubrique suggérée n'existe pas ou plus : créez l'article depuis « Nouveau contenu », la piste reste affichée.",
    };
  }
  const categorySlug = section.parentSlug ?? section.slug;
  const subCategorySlug = section.parentSlug ? section.slug : undefined;

  // Même règle que la création d'un article (`newsroom.create`) : un
  // Éditeur n'écrit que dans ses rubriques.
  const allowed = viewer.profile.sectionSlugs ?? [];
  if (
    viewer.role.slug !== "administrateur" &&
    allowed.length > 0 &&
    !allowed.includes(categorySlug)
  ) {
    throw accessError("FORBIDDEN");
  }

  const authors = await ctx.db.query("authors").collect();
  const author =
    authors.find((row) => row.slug === viewer.profile.authorSlug) ?? authors[0];
  if (!author) {
    return {
      blocked:
        "Aucune signature n'existe encore : créez-en une avant de retenir une piste.",
    };
  }

  const title = lead.title.trim() || "Piste de veille";
  let slug = slugify(title);
  for (let suffix = 2; ; suffix += 1) {
    const clash = await ctx.db
      .query("articles")
      .withIndex("by_slug", (q) => q.eq("slug", slug))
      .unique();
    if (!clash) break;
    slug = `${slugify(title)}-${suffix}`;
  }

  const body: Block[] = [
    {
      type: "paragraph",
      text: `**Note de veille — à vérifier avant toute publication.** ${lead.summary}`,
    },
  ];
  if (lead.why) {
    body.push({ type: "paragraph", text: `Pourquoi maintenant : ${lead.why}` });
  }
  if (lead.sources.length > 0) {
    body.push(
      { type: "heading", level: 2, text: "Sources à consulter" },
      { type: "list", ordered: false, items: lead.sources.map(sourceAsLink) }
    );
  }

  const now = Date.now();
  const articleId = await insertArticle(ctx, {
    title,
    slug,
    dek: "",
    body,
    status: "draft",
    categorySlug,
    subCategorySlug,
    authorSlug: author.slug,
    galleryMediaKeys: [],
    keyPoints: [],
    seo: { description: "", keywords: [] },
    origin: "redaction",
    feature: "none",
    readingMinutes: readingMinutes(title, "", body),
    tags: [],
    createdAt: now,
    publishedAt: now,
    updatedAt: now,
    views: 0,
    searchText: searchText(title, "", [], body),
  });
  await recordAudit(
    ctx,
    viewer,
    "article.create",
    "article",
    articleId,
    `${title} (piste de veille)`
  );
  return { articleId, sectionName: section.name };
}

/* -------------------------------------------------------------------------
   Internals used by the runtime
   ------------------------------------------------------------------------- */

export const agentEnabled = internalQuery({
  args: { key: agentKey },
  returns: v.object({ enabled: v.boolean(), model: v.string() }),
  handler: async (ctx, { key }) => {
    const row = await ctx.db
      .query("agentConfigs")
      .withIndex("by_key", (q) => q.eq("agentKey", key))
      .unique();
    return {
      enabled: row?.enabled ?? true,
      model: row?.model ?? AGENT_MODELS[key],
    };
  },
});

export const budgetState = internalQuery({
  args: {},
  returns: v.object({
    period: v.string(),
    spentMicros: v.number(),
    capMicros: v.number(),
    stopped: v.boolean(),
    alerting: v.boolean(),
  }),
  handler: async (ctx) => {
    const period = periodOf(Date.now());
    const runs = await ctx.db
      .query("agentRuns")
      .withIndex("by_period", (q) => q.eq("period", period))
      .collect();
    const settings = await ctx.db
      .query("settings")
      .withIndex("by_key", (q) => q.eq("key", "site"))
      .unique();
    const capMicros = settings?.agentsMonthlyCapMicros ?? 25_000_000;
    const ratio = settings?.agentsAlertRatio ?? 0.8;
    const spentMicros = runs.reduce((sum, item) => sum + item.costMicros, 0);
    return {
      period,
      spentMicros,
      capMicros,
      stopped: spentMicros >= capMicros,
      alerting: spentMicros >= capMicros * ratio,
    };
  },
});

export const rejectedFingerprints = internalQuery({
  args: { targetType, targetId: v.string() },
  returns: v.array(v.string()),
  handler: async (ctx, args) => {
    const rows = await ctx.db
      .query("agentSuggestions")
      .withIndex("by_target", (q) =>
        q
          .eq("targetType", args.targetType)
          .eq("targetId", args.targetId)
          .eq("status", "rejected")
      )
      .collect();
    return rows.map((row) => row.fingerprint);
  },
});

export const startRun = internalMutation({
  args: {
    agentKey,
    mode: v.union(v.literal("live"), v.literal("simulated")),
    model: v.string(),
    targetType,
    targetId: v.string(),
    targetLabel: v.string(),
    inputDigest: v.string(),
    triggeredBy: v.string(),
  },
  returns: v.id("agentRuns"),
  handler: async (ctx, args) => {
    const now = Date.now();
    return await ctx.db.insert("agentRuns", {
      ...args,
      status: "running",
      summary: "",
      inputTokens: 0,
      outputTokens: 0,
      costMicros: 0,
      period: periodOf(now),
      createdAt: now,
    });
  },
});

export const blockRun = internalMutation({
  args: {
    agentKey,
    targetType,
    targetId: v.string(),
    targetLabel: v.string(),
    reason: v.string(),
    triggeredBy: v.string(),
  },
  returns: v.id("agentRuns"),
  handler: async (ctx, args) => {
    const now = Date.now();
    return await ctx.db.insert("agentRuns", {
      agentKey: args.agentKey,
      status: "blocked",
      mode: "simulated",
      model: "-",
      targetType: args.targetType,
      targetId: args.targetId,
      targetLabel: args.targetLabel,
      inputDigest: "",
      summary: args.reason,
      inputTokens: 0,
      outputTokens: 0,
      costMicros: 0,
      period: periodOf(now),
      triggeredBy: args.triggeredBy,
      createdAt: now,
      finishedAt: now,
    });
  },
});

export const failRun = internalMutation({
  args: { id: v.id("agentRuns"), error: v.string() },
  returns: v.null(),
  handler: async (ctx, { id, error }) => {
    await ctx.db.patch(id, {
      status: "failed",
      error,
      summary: "L'agent n'a pas abouti. La tâche reste faisable à la main.",
      finishedAt: Date.now(),
    });
    return null;
  },
});

export const completeRun = internalMutation({
  args: {
    id: v.id("agentRuns"),
    summary: v.string(),
    payload: v.optional(v.string()),
    /** Set when a live call failed and the offline stand-in took over. */
    fallbackError: v.optional(v.string()),
    inputTokens: v.number(),
    outputTokens: v.number(),
    costMicros: v.number(),
    proposals: v.array(
      v.object({
        field: v.string(),
        label: v.string(),
        rationale: v.string(),
        current: v.optional(v.string()),
        proposed: v.string(),
        /** Identity of the proposal when its wording varies between runs. */
        key: v.optional(v.string()),
      })
    ),
  },
  returns: v.number(),
  handler: async (ctx, args) => {
    const run = await ctx.db.get(args.id);
    if (!run) return 0;

    await ctx.db.patch(args.id, {
      status: "succeeded",
      summary: args.summary,
      payload: args.payload,
      ...(args.fallbackError
        ? { mode: "simulated" as const, error: args.fallbackError }
        : {}),
      inputTokens: args.inputTokens,
      outputTokens: args.outputTokens,
      costMicros: args.costMicros,
      finishedAt: Date.now(),
    });

    // Le tableau de veille est un seul et même sujet, dont les rejets
    // s'accumulent sans fin : ils sont cherchés un par un plus bas, par
    // l'index des empreintes, au lieu d'être tous lus ici.
    const refused = new Set(
      run.targetType === "veille"
        ? []
        : (
            await ctx.db
              .query("agentSuggestions")
              .withIndex("by_target", (q) =>
                q
                  .eq("targetType", run.targetType)
                  .eq("targetId", run.targetId)
                  .eq("status", "rejected")
              )
              .collect()
          ).map((row) => row.fingerprint)
    );

    const now = Date.now();
    let kept = 0;
    for (const proposal of args.proposals) {
      const print = fingerprint(
        proposal.field,
        proposal.key ?? proposal.proposed
      );
      // CDC §4.6 : « une suggestion rejetée n'est jamais réappliquée
      // silencieusement ». Elle n'est même pas re-proposée.
      if (refused.has(print)) continue;
      // La veille tourne chaque matin sur le même tableau : une piste déjà
      // proposée — en attente, retenue ou rejetée — n'y revient pas. Lu par
      // l'index des empreintes : une ligne, pas tout l'historique.
      if (run.targetType === "veille") {
        const seen = await ctx.db
          .query("agentSuggestions")
          .withIndex("by_fingerprint", (q) =>
            q
              .eq("targetType", "veille")
              .eq("targetId", run.targetId)
              .eq("fingerprint", print)
          )
          .first();
        if (seen) continue;
      }
      await ctx.db.insert("agentSuggestions", {
        runId: args.id,
        agentKey: run.agentKey,
        targetType: run.targetType,
        targetId: run.targetId,
        field: proposal.field,
        label: proposal.label,
        rationale: proposal.rationale,
        current: proposal.current,
        proposed: proposal.proposed,
        fingerprint: print,
        status: "pending",
        createdAt: now,
      });
      kept += 1;
    }
    return kept;
  },
});

/** Context loaders — an action has no database handle. */
export const articleContext = internalQuery({
  args: { id: v.id("articles") },
  returns: v.union(
    v.object({
      title: v.string(),
      dek: v.string(),
      slug: v.string(),
      categoryName: v.string(),
      tags: v.array(v.string()),
      metaDescription: v.string(),
      blocks: v.array(
        v.object({ index: v.number(), type: v.string(), text: v.string() })
      ),
      bodyText: v.string(),
      corpus: v.array(v.object({ slug: v.string(), title: v.string() })),
    }),
    v.null()
  ),
  handler: async (ctx, { id }) => {
    const row = await ctx.db.get(id);
    if (!row) return null;
    const category = await ctx.db
      .query("categories")
      .withIndex("by_slug", (q) => q.eq("slug", row.categorySlug))
      .unique();
    const corpus = await ctx.db
      .query("articles")
      .withIndex("by_status_date", (q) => q.eq("status", "published"))
      .order("desc")
      .take(60);

    const blocks: { index: number; type: string; text: string }[] = [];
    row.body.forEach((block, index) => {
      if (block.type === "paragraph" || block.type === "heading") {
        blocks.push({ index, type: block.type, text: block.text });
      } else if (block.type === "quote") {
        blocks.push({ index, type: "quote", text: block.text });
      } else if (block.type === "list") {
        blocks.push({ index, type: "list", text: block.items.join(" · ") });
      }
    });

    return {
      title: row.title,
      dek: row.dek,
      slug: row.slug,
      categoryName: category?.name ?? row.categorySlug,
      tags: row.tags,
      metaDescription: row.seo.description,
      blocks,
      bodyText: blocks.map((block) => block.text).join("\n\n"),
      corpus: corpus.map((item) => ({ slug: item.slug, title: item.title })),
    };
  },
});

export const submissionContext = internalQuery({
  args: { id: v.id("submissions") },
  returns: v.union(
    v.object({
      title: v.string(),
      dek: v.string(),
      bodyText: v.string(),
      categoryName: v.string(),
      kind: v.string(),
      organizationName: v.string(),
      corpus: v.array(v.object({ slug: v.string(), title: v.string() })),
    }),
    v.null()
  ),
  handler: async (ctx, { id }) => {
    const row = await ctx.db.get(id);
    if (!row) return null;
    const organization = await ctx.db.get(row.organizationId);
    const category = await ctx.db
      .query("categories")
      .withIndex("by_slug", (q) => q.eq("slug", row.requestedCategorySlug))
      .unique();
    const corpus = await ctx.db
      .query("articles")
      .withIndex("by_status_date", (q) => q.eq("status", "published"))
      .order("desc")
      .take(60);
    const bodyText = row.body
      .map((block) =>
        block.type === "paragraph" || block.type === "heading"
          ? block.text
          : block.type === "quote"
            ? block.text
            : block.type === "list"
              ? block.items.join(" · ")
              : ""
      )
      .filter(Boolean)
      .join("\n\n");
    return {
      title: row.title,
      dek: row.dek,
      bodyText,
      categoryName: category?.name ?? row.requestedCategorySlug,
      kind: row.kind,
      organizationName: organization?.name ?? "—",
      corpus: corpus.map((item) => ({ slug: item.slug, title: item.title })),
    };
  },
});

export const mediaContext = internalQuery({
  args: { id: v.id("media") },
  returns: v.union(
    v.object({
      key: v.string(),
      alt: v.string(),
      caption: v.string(),
      credit: v.string(),
    }),
    v.null()
  ),
  handler: async (ctx, { id }) => {
    const row = await ctx.db.get(id);
    if (!row) return null;
    return {
      key: row.key,
      alt: row.alt,
      caption: row.caption,
      credit: row.credit,
    };
  },
});

/**
 * What a watch run needs to know about the newsroom: the sections a lead
 * may be filed under, what was published lately (not to propose it again),
 * and when each section last published — the only thing the offline
 * stand-in has to say.
 */
export const watchContext = internalQuery({
  args: {},
  returns: v.object({
    now: v.number(),
    today: v.string(),
    sections: v.array(v.object({ slug: v.string(), name: v.string() })),
    coverage: v.array(
      v.object({
        slug: v.string(),
        name: v.string(),
        lastPublishedAt: v.union(v.number(), v.null()),
      })
    ),
    corpus: v.array(v.object({ slug: v.string(), title: v.string() })),
  }),
  handler: async (ctx) => {
    const now = Date.now();
    const categories = (await ctx.db.query("categories").collect())
      .filter((row) => row.isActive)
      .sort((a, b) => a.order - b.order);
    // Les domaines de la veille sont les rubriques thématiques : l'éditorial,
    // les tribunes et l'espace pro ne se « couvrent » pas par une veille.
    const watched = new Set(WATCH_DOMAINS.map((domain) => domain.key));
    const parents = categories.filter(
      (row) => !row.parentSlug && watched.has(row.slug)
    );

    const [coverage, corpus] = await Promise.all([
      Promise.all(
        parents.map(async (row) => {
          const latest = await ctx.db
            .query("articles")
            .withIndex("by_category", (q) =>
              q.eq("status", "published").eq("categorySlug", row.slug)
            )
            .order("desc")
            .first();
          return {
            slug: row.slug,
            name: row.name,
            lastPublishedAt: latest?.publishedAt ?? null,
          };
        })
      ),
      ctx.db
        .query("articles")
        .withIndex("by_status_date", (q) => q.eq("status", "published"))
        .order("desc")
        .take(60),
    ]);

    return {
      now,
      // Libreville est à UTC+1 toute l'année : pas d'heure d'été à gérer.
      today: new Date(now + 60 * 60 * 1000).toISOString().slice(0, 10),
      sections: categories
        .filter((row) => watched.has(row.parentSlug ?? row.slug))
        .map((row) => ({ slug: row.slug, name: row.name })),
      coverage,
      corpus: corpus.map((item) => ({ slug: item.slug, title: item.title })),
    };
  },
});

export const attachModerationRun = internalMutation({
  args: { submissionId: v.id("submissions"), runId: v.id("agentRuns") },
  returns: v.null(),
  handler: async (ctx, { submissionId, runId }) => {
    await ctx.db.patch(submissionId, { moderationRunId: runId });
    return null;
  },
});
