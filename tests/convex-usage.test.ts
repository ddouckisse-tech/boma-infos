import assert from "node:assert/strict";
import { test } from "node:test";
import type {
  FunctionArgs,
  FunctionReference,
  FunctionReturnType,
} from "convex/server";
import type { api } from "../convex/_generated/api";
import * as journal from "../convex/journal";
import * as library from "../convex/library";
import { createFakeDb, handlerOf } from "./support/fake-convex";
import { seedArchive, seedReferenceTables } from "./support/journal-data";

function reader<F extends FunctionReference<"query">>(fn: unknown) {
  return handlerOf<FunctionArgs<F>, FunctionReturnType<F>>(fn);
}
const home = reader<typeof api.journal.homepage>(journal.homepage);
const article = reader<typeof api.journal.article>(journal.article);
const news = reader<typeof api.journal.newsEntries>(journal.newsEntries);
const assets = reader<typeof api.library.publicAssets>(library.publicAssets);
async function fixture() {
  const fake = createFakeDb();
  await seedReferenceTables(fake);
  await seedArchive(fake, { seed: 7, count: 450, unpublished: 0 });
  fake.resetReads();
  return { fake, ctx: { db: fake.db, storage: fake.storage } };
}

test("accueil illustré : mêmes photos sans relire les articles", async () => {
  const { fake, ctx } = await fixture();
  const original = await home(ctx, {});
  const stories = [
    original.lead,
    original.dossier,
    ...original.latest,
    ...original.top,
    ...original.bySection.flatMap((s) => s.articles),
    ...original.espacePro,
  ];
  const slugs = [...new Set(stories.flatMap((s) => (s ? [s.slug] : [])))];
  const initial = fake.reads.tables.articles;
  const separate = await assets(ctx, { articleSlugs: slugs });
  const baseline = fake.reads.bytes;
  fake.resetReads();
  const { assets: photos, ...edition } = await home(ctx, {
    includeAssets: true,
  });
  assert.deepEqual(edition, original);
  assert.deepEqual(photos, separate);
  assert.equal(fake.reads.tables.articles, initial);
  assert.ok(fake.reads.bytes < baseline * 0.8);
  console.log("Accueil, octets lus avant / après", baseline, fake.reads.bytes);
});

test("détail : un seul article, sa signature et ses rubriques", async () => {
  const { fake, ctx } = await fixture();
  const slug = String(fake.all("articles")[0].slug);
  const result = await article(ctx, { slug, includeAssets: true });
  assert.ok(result);
  assert.equal(fake.reads.tables.articles, 1);
  assert.equal(fake.reads.tables.authors, 1);
  assert.equal(fake.reads.tables.categories, result.subCategorySlug ? 2 : 1);
  assert.deepEqual(result.assets, []);
});

test("Google Actualités : seuls les articles publiés des dernières 48 h sont lus, sans médias", async () => {
  const { fake, ctx } = await fixture();
  assert.deepEqual(await news(ctx, {}), []);
  assert.equal(fake.reads.documents, 0);
  const now = Date.now();
  const rows = fake.all("articles");
  await fake.db.patch(rows[0]._id, {
    origin: "redaction",
    publishedAt: now - 1000,
  });
  await fake.db.patch(rows[1]._id, {
    origin: "partenaire",
    publishedAt: now - 5000,
  });
  await fake.db.patch(rows[2]._id, {
    status: "draft",
    publishedAt: now - 5000,
  });
  await fake.db.patch(rows[3]._id, { publishedAt: now + 3600000 });
  await fake.db.patch(rows[4]._id, { publishedAt: now - 48 * 3600000 - 1 });
  fake.resetReads();
  assert.deepEqual(await news(ctx, {}), [
    { slug: rows[0].slug, title: rows[0].title, publishedAt: now - 1000 },
  ]);
  assert.equal(fake.reads.documents, 2);
  assert.equal(fake.reads.tables.media, undefined);
});
