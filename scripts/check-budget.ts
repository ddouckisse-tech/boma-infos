/**
 * Performance budget — CAHIER-DES-CHARGES.md §5.4.
 *
 *   bun run scripts/check-budget.ts
 *
 * Editorial photos are measured separately so an editor never needs to
 * degrade a photograph to ship the application. Broken resources, excess
 * JavaScript, and excess weight or requests for everything else still fail.
 *
 * ## What it measures, and why the numbers are real
 *
 * It reads the **prerendered HTML** of `.next/server/app/**`. When a configured
 * AdSense integration needs a request nonce, it instead fetches the dynamic
 * HTML from the local production build, without running browser scripts.
 * It then adds up what a cold mobile visit downloads before consent:
 *
 *  - the document, the stylesheets and the scripts, **gzipped**, because that
 *    is how they cross the network — except the `nomodule` core-js bundle,
 *    which no browser of §5.5 downloads; it is reported separately so it is
 *    never a surprise in a network capture;
 *  - the woff2 files the document preloads (already compressed) — and the
 *    one it does not preload: the bold italic of the charter's emphasis is
 *    declared without preloading, so only a page that sets text in it makes
 *    the browser fetch it. Such a page says so (`data-face="emphase"`, on
 *    the quotation card) and is charged for the file;
 *  - editorial pictures selected for a 412 px viewport at DPR 2, using the
 *    actual file sizes. Advertising and other artwork retain the largest
 *    allowed rendition.
 *
 * It also refuses a page that contains a malformed internal link — a `href`
 * carrying a space or an escaped brace. Such a link is a silent 404 for the
 * reader, and one was really introduced here by an automated rewrite.
 *
 * Two things it deliberately does **not** do: it does not run a browser, and
 * it does not guess. Anything it cannot resolve is reported as unresolved and
 * fails the run rather than being silently dropped.
 */

import { gzipSync } from "node:zlib";
import { readdir, readFile, stat } from "node:fs/promises";
import { spawn } from "node:child_process";
import { createConnection, createServer } from "node:net";
import { setTimeout as delay } from "node:timers/promises";
import path from "node:path";
import { getAdSenseRuntimeConfig } from "../lib/ads/adsense-config";

const ROOT = path.resolve(import.meta.dirname, "..");
const NEXT_DIR = path.join(ROOT, ".next");
const PUBLIC_DIR = path.join(ROOT, "public");

/** Plafonds du §5.4. Ce sont des plafonds, pas des cibles. */
export const BUDGETS = {
  /** Poids hors photos éditoriales, en kilo-octets. */
  homeWeightKb: 600,
  articleWeightKb: 400,
  /** Requêtes hors photos éditoriales. */
  homeRequests: 50,
  articleRequests: 50,
  /** JavaScript téléchargé, gzip, en kilo-octets. */
  javascriptKb: 180,
} as const;

/**
 * Fenêtre de référence : un Android de milieu de gamme (CDC §5.5).
 *
 * **DPR 2, pas 1.** Le parc visé est en haute densité, et c'est le lecteur
 * qui paie les pixels supplémentaires : mesurer à DPR 1 donnerait un budget
 * tenu sur le papier et dépassé sur le terrain. Relevé dans un navigateur :
 * la même page d'accueil coûte 424 Ko à DPR 1 et 818 Ko à DPR 2 — c'est la
 * seconde valeur qui compte.
 */
const VIEWPORT_WIDTH = 412;
const DEVICE_PIXEL_RATIO = 2;

export type Asset = { url: string; bytes: number; kind: string };

type PageReport = ReturnType<typeof summarizeAssets> & {
  route: string;
  file: string;
  assets: Asset[];
  /** `nomodule` polyfills: served, but not to any browser of §5.5. */
  legacyBytes: number;
  unresolved: string[];
};

const KB = (bytes: number) => bytes / 1024;
const fmt = (bytes: number) => `${KB(bytes).toFixed(1)} Ko`;

const gzipCache = new Map<string, number>();

/** Transferred size of a file under `.next` or `public`. */
async function transferBytes(url: string): Promise<number | null> {
  const clean = url.split(/[?#]/)[0];
  const cached = gzipCache.get(url);
  if (cached !== undefined) return cached;

  if (/^https:\/\//.test(clean)) {
    // Only the configured media store may be contacted during the build.
    const allowed = process.env.NEXT_PUBLIC_CONVEX_URL;
    if (!allowed || new URL(clean).origin !== new URL(allowed).origin)
      return null;
    try {
      const response = await fetch(url, {
        signal: AbortSignal.timeout(30_000),
      });
      if (
        !response.ok ||
        !response.headers.get("content-type")?.startsWith("image/")
      )
        return null;
      const bytes = (await response.arrayBuffer()).byteLength;
      if (!bytes) return null;
      gzipCache.set(url, bytes);
      return bytes;
    } catch {
      return null;
    }
  }

  const candidates = clean.startsWith("/_next/")
    ? [
        path.join(
          NEXT_DIR,
          clean
            .replace("/_next/", "")
            .replace(/%5B/gi, "[")
            .replace(/%5D/gi, "]")
        ),
      ]
    : [path.join(PUBLIC_DIR, clean), path.join(NEXT_DIR, "static", clean)];

  for (const candidate of candidates) {
    try {
      const info = await stat(candidate);
      if (!info.isFile()) continue;
      // Les formats déjà compressés (images, polices woff2) ne gagnent rien
      // à la compression de transport : on prend leur taille sur disque.
      const compressible = /\.(js|css|json|svg|xml|txt|map)$/.test(candidate);
      const bytes = compressible
        ? gzipSync(await readFile(candidate)).byteLength
        : info.size;
      if (!bytes) return null;
      gzipCache.set(url, bytes);
      return bytes;
    } catch {
      // Candidat suivant.
    }
  }
  return null;
}

/** Resolve the journal's sizes presets on the reference Android viewport. */
function displayWidth(sizes: string): number {
  for (const clause of sizes.split(",").map((part) => part.trim())) {
    const media = /^\((min|max)-width:\s*(\d+)px\)\s+(.+)$/i.exec(clause);
    if (media && !matchesWidth(media[1], Number(media[2]))) continue;
    const value = media ? media[3] : clause;
    const width = /^([\d.]+)(vw|px|rem)$/.exec(value);
    if (width) return pixels(Number(width[1]), width[2]);
    const calc = /^calc\(([\d.]+)vw\s*-\s*([\d.]+)(px|rem)\)$/.exec(value);
    if (calc)
      return pixels(Number(calc[1]), "vw") - pixels(Number(calc[2]), calc[3]);
  }
  return VIEWPORT_WIDTH;
}

function pixels(value: number, unit: string) {
  if (unit === "vw") return (value * VIEWPORT_WIDTH) / 100;
  return unit === "rem" ? value * 16 : value;
}

function matchesWidth(kind: string, threshold: number) {
  return kind === "min"
    ? VIEWPORT_WIDTH >= threshold
    : VIEWPORT_WIDTH <= threshold;
}

function activeSource(tag: string) {
  const media = attr(tag, "media");
  const width = media && /^\((min|max)-width:\s*(\d+)px\)$/i.exec(media);
  return !width || matchesWidth(width[1], Number(width[2]));
}

/** Only editorial photos use the expected transfer. Ads keep their worst case. */
function pickFromSrcSet(
  srcset: string,
  sizes: string,
  editorial: boolean
): string | null {
  const target = displayWidth(sizes) * DEVICE_PIXEL_RATIO;
  const candidates = srcset
    .split(",")
    .flatMap((entry) => {
      const match = /^(\S+)\s+(\d+)w$/.exec(entry.trim());
      return match && Number(match[2]) > 0
        ? [{ url: match[1], width: Number(match[2]) }]
        : [];
    })
    .sort((a, b) => a.width - b.width);
  if (editorial) {
    const selected = candidates.find(({ width }) => width >= target);
    if (selected) return selected.url;
  }
  return candidates.at(-1)?.url ?? null;
}

/**
 * Both checks count one request per chosen resource. A preload of the same
 * photo is not a second transfer. An ad sharing its URL still counts toward
 * the ordinary page ceiling.
 */
export function imageRequests(html: string, unresolved: string[]) {
  const images = new Map<string, "photo" | "image">();
  const photoSets = new Set<string>();
  const add = (url: string | null, editorial = false, preload = false) => {
    if (!url) {
      unresolved.push("image sans URL ou srcset valide");
      return;
    }
    const key = url.replaceAll("&amp;", "&").split("#")[0];
    if (!key) {
      unresolved.push("image sans URL valide");
      return;
    }
    if (key.startsWith("data:")) return;
    if (!images.has(key) || (!editorial && !preload)) {
      images.set(key, editorial ? "photo" : "image");
    }
  };

  const pictures = /<picture\b[^>]*>[\s\S]*?<\/picture>/gi;
  for (const picture of html.match(pictures) ?? []) {
    const editorial =
      attr(picture.slice(0, picture.indexOf(">")), "data-editorial") === "true";
    const source =
      (picture.match(/<source\b[^>]*>/gi) ?? []).find(
        (tag) =>
          activeSource(tag) &&
          attr(tag, "srcset") &&
          /^image\/(?:avif|webp|jpeg|png)$/i.test(
            attr(tag, "type") ?? "image/webp"
          )
      ) ??
      picture.match(/<img\b[^>]*>/i)?.[0] ??
      "";
    const srcset = attr(source, "srcset");
    if (editorial && srcset) photoSets.add(srcset);
    add(
      srcset
        ? pickFromSrcSet(srcset, attr(source, "sizes") ?? "100vw", editorial)
        : attr(source, "src"),
      editorial
    );
  }

  for (const tag of html.replace(pictures, "").match(/<img\b[^>]*>/gi) ?? []) {
    const srcset = attr(tag, "srcset");
    add(
      srcset
        ? pickFromSrcSet(srcset, attr(tag, "sizes") ?? "100vw", false)
        : attr(tag, "src")
    );
  }
  for (const tag of html.match(/<use\b[^>]*>/gi) ?? []) {
    const href = attr(tag, "href");
    if (href && !href.startsWith("#")) add(href);
  }
  for (const tag of html.match(/<link\b[^>]*>/gi) ?? []) {
    if (
      attr(tag, "rel") !== "preload" ||
      attr(tag, "as") !== "image" ||
      !activeSource(tag)
    )
      continue;
    const srcset = attr(tag, "imagesrcset");
    const editorial = !!srcset && photoSets.has(srcset);
    add(
      srcset
        ? pickFromSrcSet(srcset, attr(tag, "imagesizes") ?? "100vw", editorial)
        : attr(tag, "href"),
      editorial,
      true
    );
  }
  return images;
}

export function summarizeAssets(assets: Asset[]) {
  let totalBytes = 0;
  let javascriptBytes = 0;
  let editorialBytes = 0;
  let editorialRequests = 0;
  for (const asset of assets) {
    totalBytes += asset.bytes;
    if (asset.kind === "js") javascriptBytes += asset.bytes;
    if (asset.kind === "photo") {
      editorialBytes += asset.bytes;
      editorialRequests++;
    }
  }
  return {
    totalBytes,
    requests: assets.length,
    javascriptBytes,
    editorialBytes,
    editorialRequests,
    budgetBytes: totalBytes - editorialBytes,
    budgetRequests: assets.length - editorialRequests,
  };
}

export function transferSummary(report: ReturnType<typeof summarizeAssets>) {
  const count = (n: number) => `${n} requête${n > 1 ? "s" : ""}`;
  return `Total de ${fmt(report.totalBytes)} en ${count(report.requests)}, dont ${fmt(report.editorialBytes)} en ${count(report.editorialRequests)} pour les photos éditoriales.`;
}

/** The text of a stylesheet of the build, or nothing if it is not on disk. */
async function readStylesheet(href: string): Promise<string> {
  const clean = href.split(/[?#]/)[0];
  if (!clean.startsWith("/_next/")) return "";
  try {
    return await readFile(
      path.join(
        NEXT_DIR,
        clean.replace("/_next/", "").replace(/%5B/gi, "[").replace(/%5D/gi, "]")
      ),
      "utf8"
    );
  } catch {
    return "";
  }
}

function attr(tag: string, name: string): string | null {
  return new RegExp(`\\s${name}="([^"]*)"`, "i").exec(tag)?.[1] ?? null;
}

export async function analyse(
  route: string,
  file: string,
  renderedHtml?: string
): Promise<PageReport> {
  const raw = renderedHtml ?? (await readFile(file, "utf8"));

  const assets: Asset[] = [];
  const unresolved: string[] = [];
  const seen = new Set<string>();
  let legacyBytes = 0;

  const push = async (url: string, kind: string) => {
    if (url.startsWith("data:")) return;
    if (
      (!url.startsWith("/") && !url.startsWith("https://")) ||
      url.startsWith("//")
    ) {
      unresolved.push(url);
      return;
    }
    const key = url.split("#")[0];
    if (seen.has(key)) return;
    seen.add(key);
    const bytes = await transferBytes(key);
    if (bytes === null) {
      unresolved.push(key.split("?")[0]);
      return;
    }
    assets.push({ url: key.split("?")[0], bytes, kind });
  };

  // Le document lui-même.
  assets.push({
    url: route,
    bytes: gzipSync(Buffer.from(raw, "utf8")).byteLength,
    kind: "document",
  });

  const stylesheets: string[] = [];
  for (const tag of raw.match(/<link\b[^>]*>/g) ?? []) {
    const rel = attr(tag, "rel") ?? "";
    const href = attr(tag, "href");
    if (!href) continue;
    if (rel.includes("stylesheet")) {
      stylesheets.push(href);
      await push(href, "css");
    } else if (rel.includes("preload")) {
      const as = attr(tag, "as") ?? "";
      if (as === "font") await push(href, "font");
      else if (as === "script") await push(href, "js");
      else if (as === "style") await push(href, "css");
    }
  }

  // L'emphase de la charte : sa fonte italique n'est pas préchargée, mais la
  // page qui s'en sert la télécharge bel et bien. On la retrouve dans les
  // feuilles de style de la page — la face italique du sous-ensemble latin —
  // et on la compte. Introuvable alors que la page l'utilise : la mesure est
  // refusée plutôt que flattée.
  if (/data-face="emphase"/.test(raw)) {
    let found = false;
    for (const href of stylesheets) {
      const css = await readStylesheet(href);
      for (const face of css.match(/@font-face\s*\{[^}]*\}/g) ?? []) {
        if (!/font-style:\s*italic/.test(face)) continue;
        // Le sous-ensemble latin de base, U+0000-00FF — que le CSS minifié
        // d'une compilation de production écrit `U+??`.
        if (
          !/unicode-range:\s*U\+(?:0{1,4}-0{0,2}FF\b|\?\?(?![0-9A-F?]))/i.test(
            face
          )
        )
          continue;
        const url = /url\(["']?([^"')]+\.woff2)["']?\)/.exec(face)?.[1];
        if (!url) continue;
        await push(new URL(url, `http://budget${href}`).pathname, "font");
        found = true;
      }
    }
    if (!found) unresolved.push("fonte de l'emphase (italique) introuvable");
  }

  for (const tag of raw.match(/<script\b[^>]*src="[^"]+"[^>]*>/g) ?? []) {
    const src = attr(tag, "src");
    if (!src) continue;
    // `nomodule` : le paquet de prothèses (core-js) que Next sert aux
    // navigateurs sans modules ES. Tous les navigateurs du §5.5 —
    // Safari iOS 15+, Chrome Android 100+ — l'ignorent, il n'est donc pas
    // compté. Il est tout de même signalé, pour que personne ne le
    // découvre dans un relevé réseau.
    if (/\bnoModule\b/i.test(tag)) {
      const bytes = await transferBytes(src);
      if (bytes !== null) legacyBytes += bytes;
      continue;
    }
    await push(src, "js");
  }

  for (const [url, kind] of imageRequests(raw, unresolved))
    await push(url, kind);

  // Garde-fou : un `href` malformé (espace, accolade échappée) produit un
  // lien mort que rien d'autre ne signale. Un tel lien a réellement été
  // introduit par une réécriture automatique — la compilation le refuse
  // désormais plutôt que de servir des 404 au lecteur.
  for (const tag of raw.match(/<a\b[^>]*href="[^"]*"[^>]*>/g) ?? []) {
    const href = attr(tag, "href") ?? "";
    if (!href.startsWith("/")) continue;
    if (/\s|%7B|%7D|\{|\}/.test(href)) {
      unresolved.push(`lien malformé : ${href}`);
    }
  }

  return {
    route,
    file,
    assets,
    ...summarizeAssets(assets),
    legacyBytes,
    unresolved,
  };
}

/** Finds a prerendered HTML file for a route, trying the usual layouts. */
async function findHtml(route: string): Promise<string | null> {
  const base = path.join(NEXT_DIR, "server", "app");
  const relative = route === "/" ? "index.html" : `${route.slice(1)}.html`;
  const candidates = [
    path.join(base, relative),
    path.join(base, route.slice(1), "index.html"),
  ];
  for (const candidate of candidates) {
    try {
      await stat(candidate);
      return candidate;
    } catch {
      // Candidat suivant.
    }
  }
  return null;
}

/** First prerendered article, whichever it is. */
async function firstArticle(): Promise<string | null> {
  const dir = path.join(NEXT_DIR, "server", "app", "article");
  try {
    const entries = await readdir(dir, { withFileTypes: true });
    const file = entries.find(
      (entry) => entry.isFile() && entry.name.endsWith(".html")
    );
    if (file) return `/article/${file.name.replace(/\.html$/, "")}`;
    const folder = entries.find((entry) => entry.isDirectory());
    if (folder) return `/article/${folder.name}`;
  } catch {
    // Aucun article prérendu.
  }
  return null;
}

/** Reserve an ephemeral loopback port, releasing it immediately before Next starts. */
async function availablePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (!address || typeof address === "string") {
        server.close();
        reject(new Error("Budget : port local indisponible."));
        return;
      }
      server.close((error) => (error ? reject(error) : resolve(address.port)));
    });
  });
}

/** Readiness probes use only TCP: no page render, tracking or external request. */
async function portIsReady(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = createConnection({ host: "127.0.0.1", port });
    const finish = (ready: boolean) => {
      socket.destroy();
      resolve(ready);
    };
    socket.setTimeout(500);
    socket.once("connect", () => finish(true));
    socket.once("error", () => finish(false));
    socket.once("timeout", () => finish(false));
  });
}

/** Use a real article link from the rendered home, never a guessed slug. */
function articleFromHome(html: string, origin: string): string | null {
  for (const tag of html.match(/<a\b[^>]*href="[^"]*"[^>]*>/g) ?? []) {
    const href = attr(tag, "href") ?? "";
    if (!href.startsWith("/article/") || /[\s\\{}]|%7[bd]/i.test(href))
      continue;
    const url = new URL(href.replaceAll("&amp;", "&"), origin);
    if (url.origin === origin && /^\/article\/[^/]+\/?$/.test(url.pathname)) {
      return url.pathname;
    }
  }
  return null;
}

/**
 * Dynamic AdSense pages cannot be found under `.next/server/app/*.html`.
 * Render the production build on loopback, then reuse exactly the same disk
 * asset accounting and ceilings. Fetch does not execute Google or CMP code,
 * does not grant consent, and the child explicitly disables audience writes.
 */
async function dynamicReports(): Promise<PageReport[]> {
  const port = await availablePort();
  const origin = `http://127.0.0.1:${port}`;
  const child = spawn(
    process.execPath,
    [
      path.join(ROOT, "node_modules", "next", "dist", "bin", "next"),
      "start",
      ROOT,
      "--hostname",
      "127.0.0.1",
      "--port",
      String(port),
    ],
    {
      cwd: ROOT,
      env: {
        ...process.env,
        NODE_ENV: "production",
        AUDIENCE_DISABLED: "1",
        NEXT_TELEMETRY_DISABLED: "1",
      },
      stdio: ["ignore", "ignore", "pipe"],
    }
  );
  // Drain stderr without echoing server errors that could contain deployment
  // configuration. A bounded local failure is enough to refuse the budget.
  child.stderr?.resume();
  let ended = false;
  let spawnError: Error | undefined;
  const closed = new Promise<void>((resolve) => {
    child.once("error", (error) => {
      spawnError = error;
      ended = true;
      resolve();
    });
    child.once("close", () => {
      ended = true;
      resolve();
    });
  });
  const controller = new AbortController();
  const interrupt = () => {
    controller.abort(new Error("Budget : mesure locale interrompue."));
    child.kill("SIGTERM");
    process.exitCode = 130;
  };
  process.once("SIGINT", interrupt);
  process.once("SIGTERM", interrupt);

  try {
    const deadline = Date.now() + 20_000;
    while (true) {
      controller.signal.throwIfAborted();
      if (ended || spawnError)
        throw new Error(
          "Budget : impossible de démarrer le build Next local ; vérifiez que `next build` a terminé."
        );
      if (await portIsReady(port)) break;
      if (Date.now() >= deadline)
        throw new Error(
          "Budget : le serveur Next local n'a pas démarré en 20 secondes."
        );
      await delay(100, undefined, { signal: controller.signal });
    }

    const fetchHtml = async (route: string) => {
      const url = new URL(route, origin);
      if (url.origin !== origin)
        throw new Error("Budget : seule une URL locale peut être mesurée.");
      const response = await fetch(url, {
        redirect: "error",
        headers: { Accept: "text/html" },
        signal: AbortSignal.any([
          controller.signal,
          AbortSignal.timeout(15_000),
        ]),
      });
      if (
        !response.ok ||
        !response.headers.get("content-type")?.includes("text/html")
      ) {
        throw new Error(
          `Budget : la page locale ${route} n'a pas renvoyé de HTML valide (HTTP ${response.status}).`
        );
      }
      return response.text();
    };
    const homeHtml = await fetchHtml("/");
    const articleRoute = articleFromHome(homeHtml, origin);
    if (!articleRoute)
      throw new Error(
        "Budget : aucun lien d'article interne trouvé dans l'accueil dynamique."
      );
    const articleHtml = await fetchHtml(articleRoute);
    const reports = await Promise.all([
      analyse("/", `${origin}/`, homeHtml),
      analyse(articleRoute, `${origin}${articleRoute}`, articleHtml),
    ]);
    controller.signal.throwIfAborted();
    return reports;
  } finally {
    try {
      if (!ended) {
        child.kill("SIGTERM");
        await Promise.race([closed, delay(3_000, undefined, { ref: false })]);
        if (!ended) {
          child.kill("SIGKILL");
          await Promise.race([closed, delay(1_000, undefined, { ref: false })]);
        }
        if (!ended)
          throw new Error(
            "Budget : le serveur Next local n'a pas pu être arrêté."
          );
      }
    } finally {
      process.removeListener("SIGINT", interrupt);
      process.removeListener("SIGTERM", interrupt);
    }
  }
}

function line(
  label: string,
  value: number,
  limit: number,
  unit: string
): { ok: boolean; text: string } {
  const ok = value <= limit;
  const rendered = unit === "Ko" ? value.toFixed(1) : String(Math.round(value));
  const suffix = unit ? ` ${unit}` : "";
  return {
    ok,
    text: `${ok ? "✓" : "✗"} ${label.padEnd(34)} ${rendered.padStart(7)}${suffix}  (plafond ${limit}${suffix})`,
  };
}

async function main() {
  const { loadEnvConfig } = await import("@next/env");
  loadEnvConfig(ROOT, false);
  const dynamicAdvertising = getAdSenseRuntimeConfig() !== null;
  let reports: PageReport[];
  if (dynamicAdvertising) {
    console.log(
      "Budget propriétaire avant consentement, poids Google/CMP à mesurer après configuration réelle."
    );
    reports = await dynamicReports();
  } else {
    const articleRoute = await firstArticle();
    const routes = ["/", articleRoute].filter((r): r is string => r !== null);

    if (routes.length < 2) {
      console.error(
        "✗ Budget : impossible de trouver une page d'article prérendue dans .next/server/app/article."
      );
      console.error(
        "  Le journal est-il vide ? Exécutez `bunx convex run seeding:run` puis recompilez."
      );
      process.exit(1);
    }

    reports = [];
    for (const route of routes) {
      const file = await findHtml(route);
      if (!file) {
        console.error(`✗ Budget : page ${route} non prérendue.`);
        process.exit(1);
      }
      reports.push(await analyse(route, file));
    }
  }

  const [home, article] = reports;
  const checks = [
    line("Poids accueil", KB(home.budgetBytes), BUDGETS.homeWeightKb, "Ko"),
    line("Requêtes accueil", home.budgetRequests, BUDGETS.homeRequests, ""),
    line(
      "JavaScript accueil",
      KB(home.javascriptBytes),
      BUDGETS.javascriptKb,
      "Ko"
    ),
    line(
      "Poids article",
      KB(article.budgetBytes),
      BUDGETS.articleWeightKb,
      "Ko"
    ),
    line(
      "Requêtes article",
      article.budgetRequests,
      BUDGETS.articleRequests,
      ""
    ),
    line(
      "JavaScript article",
      KB(article.javascriptBytes),
      BUDGETS.javascriptKb,
      "Ko"
    ),
  ];

  console.log(
    `\nBudget de performance — CDC §5.4  (fenêtre ${VIEWPORT_WIDTH} px, DPR ${DEVICE_PIXEL_RATIO}, transfert compressé)\n`
  );
  for (const report of reports)
    console.log(`  ${report.route} — ${transferSummary(report)}`);
  console.log("\n  Plafonds hors photos éditoriales, publicités incluses");
  for (const check of checks) console.log(`  ${check.text}`);

  const unresolved = reports.flatMap((report) =>
    report.unresolved.map((url) => `${report.route} → ${url}`)
  );

  if (unresolved.length > 0) {
    console.error(
      `\n✗ ${unresolved.length} ressource(s) référencée(s) mais introuvable(s) ou invalide(s) :`
    );
    for (const item of unresolved.slice(0, 20)) console.error(`    ${item}`);
    console.error(
      "  Le budget ne peut pas être calculé de façon fiable : on échoue plutôt que de sous-estimer."
    );
  }

  const failed = checks.filter((check) => !check.ok);
  if (failed.length > 0 || unresolved.length > 0) {
    // Détail des plus gros postes soumis aux plafonds.
    for (const report of reports) {
      console.error(`\n  Détail ${report.route} :`);
      for (const asset of report.assets
        .filter((asset) => asset.kind !== "photo")
        .sort((a, b) => b.bytes - a.bytes)
        .slice(0, 12)) {
        console.error(
          `    ${fmt(asset.bytes).padStart(10)}  ${asset.kind.padEnd(9)} ${asset.url}`
        );
      }
    }
    console.error(
      "\n✗ Budget de performance dépassé — la compilation est refusée.\n"
    );
    process.exit(1);
  }

  console.log(
    `\n  Hors budget, signalé : ${fmt(home.legacyBytes)} de prothèses ` +
      `\`nomodule\` (core-js), servies aux seuls navigateurs sans modules ES.`
  );
  console.log(
    dynamicAdvertising
      ? "\n✓ Les plafonds du §5.4 sont tenus pour le budget propriétaire avant consentement.\n"
      : "\n✓ Tous les plafonds du §5.4 sont tenus.\n"
  );
}

// The live checker imports the same measurement code without starting Next.
if (path.resolve(process.argv[1] ?? "") === import.meta.filename) {
  try {
    await main();
  } catch (error) {
    console.error(
      `✗ ${error instanceof Error ? error.message : "Budget : mesure impossible."}`
    );
    process.exitCode = process.exitCode || 1;
  }
}
