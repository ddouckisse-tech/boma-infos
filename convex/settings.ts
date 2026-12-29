import type { Doc } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { ConvexError } from "convex/values";
import {
  announcementValidator,
  flashFeed,
  flashItem,
  type FlashFeed,
  type FlashItem,
} from "./model/content";
import { safeEditorialUrl } from "../lib/editorial-links";
import { slugify } from "./model/text";
import { v } from "convex/values";
import { internalMutation, mutation, query } from "./_generated/server";
import { accessError, PERMISSIONS, requirePermission } from "./model/access";
import { recordAudit } from "./model/audit";
import { AGENT_KEYS, AGENT_LIST, AGENT_MODELS, agentKey } from "./model/agents";
import { linkValidator } from "./model/content";
import { periodOf } from "./model/text";

/**
 * Settings — CDC §4.4 "Réglages": site identity, social accounts,
 * newsletter, agents (individual switch, spend cap) and redirects.
 *
 * Administrator only. An Éditeur calling `save` or `setAgentEnabled` from
 * the CLI is refused by `requirePermission`, not by the absence of a menu
 * entry.
 */

const DEFAULTS = {
  key: "site",
  siteName: "BOMA Infos",
  tagline: "Toute l'actualité du Gabon",
  contactEmail: "redaction@bomainfos.com",
  /** Non communiqué par le propriétaire : rien n'est inventé ici. */
  contactPhone: "",
  social: [
    { label: "WhatsApp", url: "https://wa.me/" },
    { label: "LinkedIn", url: "https://www.linkedin.com/" },
    { label: "Facebook", url: "https://www.facebook.com/" },
  ],
  newsletterSenderName: "La rédaction de BOMA Infos",
  /** 4 = jeudi, jour d'envoi de l'hebdomadaire. */
  newsletterDay: 4,
  /** 25 $ par mois : de quoi faire tourner les huit agents sur un rythme
   *  d'un article par jour — veille quotidienne comprise, qui en consomme
   *  à elle seule une bonne part — et un plafond qui se voit passer. */
  agentsMonthlyCapMicros: 25_000_000,
  agentsAlertRatio: 0.8,
} as const;

const settingsShape = v.object({
  siteName: v.string(),
  tagline: v.string(),
  contactEmail: v.string(),
  contactPhone: v.string(),
  social: v.array(linkValidator),
  newsletterSenderName: v.string(),
  newsletterDay: v.number(),
  agentsMonthlyCapMicros: v.number(),
  agentsAlertRatio: v.number(),
  updatedAt: v.number(),
  updatedBy: v.optional(v.string()),
});

const agentShape = v.object({
  key: agentKey,
  number: v.number(),
  name: v.string(),
  what: v.string(),
  trigger: v.string(),
  fallback: v.string(),
  deferred: v.boolean(),
  enabled: v.boolean(),
  model: v.string(),
  runs: v.number(),
  costMicros: v.number(),
});

export const read = query({
  args: {},
  returns: settingsShape,
  handler: async (ctx) => {
    await requirePermission(ctx, PERMISSIONS.newsroom);
    const row = await ctx.db
      .query("settings")
      .withIndex("by_key", (q) => q.eq("key", "site"))
      .unique();
    return {
      siteName: row?.siteName ?? DEFAULTS.siteName,
      tagline: row?.tagline ?? DEFAULTS.tagline,
      contactEmail: row?.contactEmail ?? DEFAULTS.contactEmail,
      contactPhone: row?.contactPhone ?? DEFAULTS.contactPhone,
      social: row?.social ?? [...DEFAULTS.social],
      newsletterSenderName:
        row?.newsletterSenderName ?? DEFAULTS.newsletterSenderName,
      newsletterDay: row?.newsletterDay ?? DEFAULTS.newsletterDay,
      agentsMonthlyCapMicros:
        row?.agentsMonthlyCapMicros ?? DEFAULTS.agentsMonthlyCapMicros,
      agentsAlertRatio: row?.agentsAlertRatio ?? DEFAULTS.agentsAlertRatio,
      updatedAt: row?.updatedAt ?? 0,
      updatedBy: row?.updatedBy,
    };
  },
});

export const save = mutation({
  args: {
    siteName: v.string(),
    tagline: v.string(),
    contactEmail: v.string(),
    contactPhone: v.string(),
    social: v.array(linkValidator),
    newsletterSenderName: v.string(),
    newsletterDay: v.number(),
    agentsMonthlyCapMicros: v.number(),
    agentsAlertRatio: v.number(),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const viewer = await requirePermission(ctx, PERMISSIONS.settingsManage);
    const payload = {
      key: "site",
      ...args,
      agentsMonthlyCapMicros: Math.max(
        0,
        Math.round(args.agentsMonthlyCapMicros)
      ),
      agentsAlertRatio: Math.min(1, Math.max(0.1, args.agentsAlertRatio)),
      updatedAt: Date.now(),
      updatedBy: viewer.name,
    };
    const row = await ctx.db
      .query("settings")
      .withIndex("by_key", (q) => q.eq("key", "site"))
      .unique();
    if (row) await ctx.db.patch(row._id, payload);
    else await ctx.db.insert("settings", payload);

    await recordAudit(
      ctx,
      viewer,
      "settings.update",
      "settings",
      "site",
      "Réglages du site"
    );
    return null;
  },
});

/* -------------------------------------------------------------------------
   Agents
   ------------------------------------------------------------------------- */

export const agents = query({
  args: {},
  returns: v.object({
    agents: v.array(agentShape),
    period: v.string(),
    spentMicros: v.number(),
    capMicros: v.number(),
    alertRatio: v.number(),
    /** True once the cap is reached: every agent stops until next month. */
    stopped: v.boolean(),
    alerting: v.boolean(),
    keyConfigured: v.boolean(),
  }),
  handler: async (ctx) => {
    await requirePermission(ctx, PERMISSIONS.newsroom);
    const period = periodOf(Date.now());
    const configs = await ctx.db.query("agentConfigs").collect();
    const byKey = new Map(configs.map((row) => [row.agentKey, row]));
    const runs = await ctx.db
      .query("agentRuns")
      .withIndex("by_period", (q) => q.eq("period", period))
      .collect();

    const settings = await ctx.db
      .query("settings")
      .withIndex("by_key", (q) => q.eq("key", "site"))
      .unique();
    const capMicros =
      settings?.agentsMonthlyCapMicros ?? DEFAULTS.agentsMonthlyCapMicros;
    const alertRatio = settings?.agentsAlertRatio ?? DEFAULTS.agentsAlertRatio;
    const spentMicros = runs.reduce((sum, run) => sum + run.costMicros, 0);

    return {
      agents: AGENT_LIST.map((agent) => {
        const config = byKey.get(agent.key);
        const own = runs.filter((run) => run.agentKey === agent.key);
        return {
          key: agent.key,
          number: agent.number,
          name: agent.name,
          what: agent.what,
          trigger: agent.trigger,
          fallback: agent.fallback,
          deferred: agent.deferred,
          enabled: config?.enabled ?? true,
          model: config?.model ?? AGENT_MODELS[agent.key],
          runs: own.length,
          costMicros: own.reduce((sum, run) => sum + run.costMicros, 0),
        };
      }),
      period,
      spentMicros,
      capMicros,
      alertRatio,
      stopped: spentMicros >= capMicros,
      alerting: spentMicros >= capMicros * alertRatio,
      keyConfigured: (process.env.ANTHROPIC_API_KEY ?? "").trim() !== "",
    };
  },
});

export const setAgentEnabled = mutation({
  args: { key: agentKey, enabled: v.boolean() },
  returns: v.null(),
  handler: async (ctx, { key, enabled }) => {
    const viewer = await requirePermission(ctx, PERMISSIONS.agentsManage);
    const row = await ctx.db
      .query("agentConfigs")
      .withIndex("by_key", (q) => q.eq("agentKey", key))
      .unique();
    if (row) {
      await ctx.db.patch(row._id, {
        enabled,
        updatedAt: Date.now(),
        updatedBy: viewer.name,
      });
    } else {
      await ctx.db.insert("agentConfigs", {
        agentKey: key,
        enabled,
        model: AGENT_MODELS[key],
        updatedAt: Date.now(),
        updatedBy: viewer.name,
      });
    }
    await recordAudit(
      ctx,
      viewer,
      "agent.toggle",
      "agent",
      key,
      `${key} → ${enabled ? "actif" : "désactivé"}`
    );
    return null;
  },
});

/** Seeds one config row per agent, all enabled. Idempotent. */
export const ensureAgentConfigs = internalMutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    for (const key of AGENT_KEYS) {
      const row = await ctx.db
        .query("agentConfigs")
        .withIndex("by_key", (q) => q.eq("agentKey", key))
        .unique();
      if (!row) {
        await ctx.db.insert("agentConfigs", {
          agentKey: key,
          enabled: true,
          model: AGENT_MODELS[key],
          updatedAt: Date.now(),
        });
      }
    }
    return null;
  },
});

/* -------------------------------------------------------------------------
   Redirects
   ------------------------------------------------------------------------- */

export const redirects = query({
  args: {},
  returns: v.array(
    v.object({
      _id: v.id("redirects"),
      from: v.string(),
      to: v.string(),
      permanent: v.boolean(),
      createdAt: v.number(),
    })
  ),
  handler: async (ctx) => {
    await requirePermission(ctx, PERMISSIONS.settingsManage);
    const rows = await ctx.db.query("redirects").collect();
    return rows
      .sort((a, b) => b.createdAt - a.createdAt)
      .map((row) => ({
        _id: row._id,
        from: row.from,
        to: row.to,
        permanent: row.permanent,
        createdAt: row.createdAt,
      }));
  },
});

export const addRedirect = mutation({
  args: { from: v.string(), to: v.string(), permanent: v.boolean() },
  returns: v.null(),
  handler: async (ctx, args) => {
    const viewer = await requirePermission(ctx, PERMISSIONS.settingsManage);
    const from = args.from.trim();
    const to = args.to.trim();
    if (!from.startsWith("/") || !to.startsWith("/")) {
      throw new Error("Les deux chemins doivent commencer par « / ».");
    }
    if (from === to) throw new Error("Une redirection sur elle-même boucle.");
    await ctx.db.insert("redirects", {
      from,
      to,
      permanent: args.permanent,
      createdAt: Date.now(),
      createdBy: viewer.name,
    });
    await recordAudit(
      ctx,
      viewer,
      "settings.update",
      "redirect",
      from,
      `${from} → ${to}`
    );
    return null;
  },
});

export const removeRedirect = mutation({
  args: { id: v.id("redirects") },
  returns: v.null(),
  handler: async (ctx, { id }) => {
    const viewer = await requirePermission(ctx, PERMISSIONS.settingsManage);
    const row = await ctx.db.get(id);
    if (!row) throw accessError("FORBIDDEN");
    await ctx.db.delete(id);
    await recordAudit(
      ctx,
      viewer,
      "settings.update",
      "redirect",
      row.from,
      `Suppression de ${row.from}`
    );
    return null;
  },
});

async function siteSettings(ctx: QueryCtx) {
  return ctx.db
    .query("settings")
    .withIndex("by_key", (q) => q.eq("key", "site"))
    .unique();
}

// Existing installations keep their single announcement until the first edit.
function currentFeed(site: Doc<"settings"> | null): FlashFeed {
  if (site?.flashFeed) return site.flashFeed;
  const old = site?.announcement;
  return {
    revision: 0,
    enabled: old?.enabled ?? false,
    items: old?.message.trim()
      ? [{ message: old.message, href: old.href, enabled: old.enabled }]
      : [],
  };
}

function validateFeed(feed: FlashFeed): FlashFeed {
  if (feed.items.length > 30)
    throw new ConvexError("Limite de 30 flashs. Retirez les anciens titres.");
  const seen = new Set<string>();
  const items = feed.items.map((row, i) => {
    const message = row.message.trim().replace(/\s+/gu, " ");
    if (!message || message.length > 240)
      throw new ConvexError(
        `Flash ${i + 1} — indiquez un titre de 1 à 240 caractères.`
      );
    const key = message.normalize("NFC").toLowerCase();
    if (seen.has(key))
      throw new ConvexError(`Le flash ${i + 1} figure déjà dans la liste.`);
    seen.add(key);
    let href = row.href.trim();
    if (href) {
      try {
        href = safeEditorialUrl(href);
      } catch {
        throw new ConvexError(
          `Flash ${i + 1} — utilisez une adresse complète en https://.`
        );
      }
    }
    return { message, href, enabled: row.enabled };
  });
  return {
    revision: feed.revision + 1,
    enabled: feed.enabled && items.some((row) => row.enabled),
    items,
  };
}

async function storeFlash(
  ctx: MutationCtx,
  site: Doc<"settings"> | null,
  feed: FlashFeed,
  updatedBy: string
) {
  const first = feed.enabled
    ? feed.items.find((item) => item.enabled)
    : undefined;
  const update = {
    flashFeed: feed,
    // Older versions of the journal can only display the first live title.
    announcement: first ? { ...first, label: "Flash info" } : undefined,
    updatedAt: Date.now(),
    updatedBy,
  };
  if (site) await ctx.db.patch(site._id, update);
  else
    await ctx.db.insert("settings", {
      ...DEFAULTS,
      social: [...DEFAULTS.social],
      ...update,
    });
}

export const publicFlashFeed = query({
  args: {},
  returns: v.array(v.object({ message: v.string(), href: v.string() })),
  handler: async (ctx) => {
    const feed = currentFeed(await siteSettings(ctx));
    return feed.enabled
      ? feed.items
          .filter((row) => row.enabled)
          .map(({ message, href }) => ({ message, href }))
      : [];
  },
});

export const flashEditor = query({
  args: {},
  returns: flashFeed,
  handler: async (ctx) => {
    await requirePermission(ctx, PERMISSIONS.settingsManage);
    return currentFeed(await siteSettings(ctx));
  },
});

export const saveFlashFeed = mutation({
  args: {
    revision: v.number(),
    enabled: v.boolean(),
    items: v.array(flashItem),
  },
  returns: flashFeed,
  handler: async (ctx, args) => {
    const viewer = await requirePermission(ctx, PERMISSIONS.settingsManage);
    const site = await siteSettings(ctx);
    if (args.revision !== currentFeed(site).revision)
      throw new ConvexError(
        "Le bandeau a changé. Rechargez la liste avant de publier."
      );
    const feed = validateFeed(args);
    await storeFlash(ctx, site, feed, viewer.name);
    const count = feed.enabled
      ? feed.items.filter((item) => item.enabled).length
      : 0;
    await recordAudit(
      ctx,
      viewer,
      "settings.update",
      "settings",
      "site",
      `Flash info — ${count} en ligne sur ${feed.items.length}`
    );
    return feed;
  },
});

// One-time import via the Convex operator CLI. Never overwrite an editor's changes.
export const initializeFlashFeed = internalMutation({
  args: { titles: v.array(v.string()) },
  returns: v.boolean(),
  handler: async (ctx, { titles }) => {
    const site = await siteSettings(ctx);
    if (site?.flashFeed) return false;
    if (!titles.length) throw new ConvexError("Aucun titre à importer.");
    const items: FlashItem[] = titles.map((message) => ({
      message,
      href: "",
      enabled: true,
    }));
    for (const old of currentFeed(site).items) {
      if (
        !items.some(
          (row) =>
            row.message.trim().toLowerCase() ===
            old.message.trim().toLowerCase()
        )
      )
        items.push(old);
    }
    const feed = validateFeed({ revision: 0, enabled: true, items });
    await storeFlash(ctx, site, feed, "Import Flash info");
    await ctx.db.insert("auditLog", {
      at: Date.now(),
      actorSubject: "-",
      actorName: "Import Flash info",
      actorRole: "système",
      action: "settings.update",
      targetType: "settings",
      targetId: "site",
      summary: `Flash info — import de ${titles.length} titres`,
    });
    return true;
  },
});

export const publicAnnouncement = query({
  args: {},
  returns: v.union(v.null(), announcementValidator),
  handler: async (ctx) => {
    const row = await ctx.db
      .query("settings")
      .withIndex("by_key", (q) => q.eq("key", "site"))
      .unique();
    return row?.announcement?.enabled ? row.announcement : null;
  },
});
export const editorialSettings = query({
  args: {},
  returns: v.object({
    announcement: v.optional(announcementValidator),
    authors: v.array(
      v.object({
        slug: v.string(),
        name: v.string(),
        role: v.string(),
        bio: v.string(),
      })
    ),
  }),
  handler: async (ctx) => {
    await requirePermission(ctx, PERMISSIONS.settingsManage);
    const site = await ctx.db
      .query("settings")
      .withIndex("by_key", (q) => q.eq("key", "site"))
      .unique();
    const authors = await ctx.db.query("authors").collect();
    return {
      announcement: site?.announcement,
      authors: authors.map(({ slug, name, role, bio }) => ({
        slug,
        name,
        role,
        bio,
      })),
    };
  },
});
export const saveAnnouncement = mutation({
  args: { announcement: announcementValidator },
  returns: v.null(),
  handler: async (ctx, { announcement: a }) => {
    const viewer = await requirePermission(ctx, PERMISSIONS.settingsManage);
    const announcement = {
      enabled: a.enabled,
      label: a.label.trim(),
      message: a.message.trim(),
      href: a.href.trim(),
    };
    if (
      announcement.label.length > 30 ||
      announcement.message.length > 240 ||
      (a.enabled && (!announcement.message || !announcement.label))
    )
      throw new Error("Vérifiez le libellé et le message du bandeau.");
    if (announcement.href)
      announcement.href = safeEditorialUrl(announcement.href);
    const site = await ctx.db
      .query("settings")
      .withIndex("by_key", (q) => q.eq("key", "site"))
      .unique();
    if (site?.flashFeed)
      throw new ConvexError(
        "Le bandeau se gère désormais dans Flash info. Rechargez la rédaction."
      );
    const update = {
      announcement,
      updatedAt: Date.now(),
      updatedBy: viewer.name,
    };
    if (site) await ctx.db.patch(site._id, update);
    else
      await ctx.db.insert("settings", {
        ...DEFAULTS,
        social: [...DEFAULTS.social],
        ...update,
      });
    await recordAudit(
      ctx,
      viewer,
      "settings.update",
      "settings",
      "site",
      a.enabled ? "Bandeau activé ou modifié" : "Bandeau désactivé"
    );
    return null;
  },
});
export const saveByline = mutation({
  args: {
    slug: v.optional(v.string()),
    name: v.string(),
    role: v.string(),
    bio: v.string(),
  },
  returns: v.string(),
  handler: async (ctx, args) => {
    const viewer = await requirePermission(ctx, PERMISSIONS.settingsManage);
    const name = args.name.trim().replace(/\s+/gu, " "),
      role = args.role.trim(),
      bio = args.bio.trim();
    if (!name || name.length > 100 || role.length > 100 || bio.length > 1500)
      throw new Error("Vérifiez le nom, la fonction et la biographie.");
    const authors = await ctx.db.query("authors").collect();
    const current = authors.find((row) => row.slug === args.slug);
    if (args.slug !== undefined && !current)
      throw new Error("Signature introuvable.");
    if (
      authors.some(
        (a) =>
          a.slug !== args.slug && a.name.toLowerCase() === name.toLowerCase()
      )
    )
      throw new Error("Ce nom est déjà utilisé.");
    let slug = current?.slug ?? slugify(name);
    if (!current) {
      const base = slug;
      for (let i = 2; authors.some((a) => a.slug === slug); i++)
        slug = base + "-" + i;
      await ctx.db.insert("authors", { name, role, bio, slug, links: [] });
    } else
      await ctx.db.patch(current._id, {
        name,
        role,
        bio,
        ...(current.role !== role || current.bio !== bio
          ? { englishProfile: undefined }
          : {}),
      });
    await recordAudit(
      ctx,
      viewer,
      "settings.update",
      "author",
      slug,
      "Signature · " + name
    );
    return slug;
  },
});
