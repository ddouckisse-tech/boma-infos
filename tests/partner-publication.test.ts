import assert from "node:assert/strict";
import { test } from "node:test";
import {
  publishSubmission,
  reject,
  reopen,
  requestChanges,
  startReview,
} from "../convex/portal";
import { createFakeDb, handlerOf, signedIn } from "./support/fake-convex";
import { seedReferenceTables } from "./support/journal-data";

const publish = handlerOf<
  {
    id: string;
    categorySlug: string;
    authorSlug: string;
    schedule: boolean;
    heroMediaKey?: string;
    publishAt?: number;
  },
  { slug: string; status: string }
>(publishSubmission);

async function fixture(status = "submitted") {
  const fake = createFakeDb();
  const ctx = signedIn(fake);
  await seedReferenceTables(fake);
  const [organizationId] = fake.seed("organizations", [
    { approved: true, contactEmail: "partner@example.test" },
  ]);
  const [id] = fake.seed("submissions", [
    {
      status,
      organizationId,
      title: "Annonce partenaire",
      dek: "Présentation de cette annonce.",
      body: [
        { type: "paragraph", text: "Information de l’entreprise. ".repeat(10) },
      ],
      mediaKeys: ["port-owendo"],
      kind: "communique",
      requestedPublishAt: Date.now() + 86_400_000,
      requestedCategorySlug: "espace-pro",
      reviewNotes: [],
    },
  ]);
  fake.resetReads();
  return {
    ctx,
    fake,
    args: {
      id,
      categorySlug: "espace-pro",
      authorSlug: "boma-infos",
      schedule: false,
    },
  };
}

test("publish now is an explicit action and ignores the company's preferred date", async () => {
  const { ctx, fake, args } = await fixture();
  const now = Date.now();
  const result = await publish(ctx, { ...args, heroMediaKey: "port-gentil" });
  assert.equal(result.status, "published");
  const article = fake.all("articles")[0];
  assert.equal(article.origin, "partenaire");
  assert.ok(
    Number(article.publishedAt) >= now &&
      Number(article.publishedAt) <= Date.now()
  );
  assert.equal(article.heroMediaKey, "port-gentil");
  assert.deepEqual(article.galleryMediaKeys, ["port-owendo"]);
  assert.equal(fake.all("mediaUsages").length, 2);
  assert.equal(fake.all("submissions")[0].publishedArticleSlug, result.slug);
  assert.equal(fake.scheduled.length, 0);
  assert.equal(fake.all("notifications").length, 1);
  await assert.rejects(publish(ctx, args));
  assert.equal(fake.all("articles").length, 1);
  assert.equal(fake.all("notifications").length, 1);
});

test("in-review deposits can be scheduled explicitly in the future without any automatic post", async () => {
  const { ctx, fake, args } = await fixture();
  await handlerOf(startReview)(ctx, { id: args.id });
  const publishAt = Date.now() + 60_000;
  const result = await publish(ctx, { ...args, schedule: true, publishAt });
  assert.equal(result.status, "scheduled");
  assert.equal(fake.all("articles")[0].publishedAt, publishAt);
  assert.equal(fake.all("submissions")[0].status, "scheduled");
  assert.equal(fake.scheduled.length, 0);
  assert.ok(
    fake.all("auditLog").some((log) => log.action === "article.schedule")
  );
});

test("a missing, invalid or elapsed schedule never falls back to the requested date or now", async () => {
  const { ctx, fake, args } = await fixture();
  for (const publishAt of [undefined, NaN, Infinity, 1e20, 0, Date.now() - 1]) {
    await assert.rejects(
      publish(ctx, { ...args, schedule: true, publishAt }),
      /à venir/
    );
  }
  await assert.rejects(
    publish(ctx, { ...args, publishAt: Date.now() + 60_000 }),
    /programmation/
  );
  assert.deepEqual(fake.writes, []);
});

test("drafts, deposits waiting for changes and previous decisions cannot be published", async () => {
  for (const status of [
    "draft",
    "changes_requested",
    "rejected",
    "published",
    "scheduled",
  ]) {
    const { ctx, fake, args } = await fixture(status);
    await assert.rejects(publish(ctx, args));
    await assert.rejects(
      handlerOf(reject)(ctx, { id: args.id, reason: "Dossier à reprendre" })
    );
    await assert.rejects(
      handlerOf(requestChanges)(ctx, {
        id: args.id,
        comment: "Dossier à reprendre",
      })
    );
    if (status !== "rejected") {
      await assert.rejects(handlerOf(reopen)(ctx, { id: args.id }));
    }
    assert.deepEqual(fake.writes, []);
  }
});

test("only permitted sections and existing bylines can be used, with a working photo", async () => {
  const { ctx, fake, args } = await fixture();
  const user = fake.all("users")[0];
  await fake.db.patch(user._id, { roleSlug: "entreprise" });
  await assert.rejects(publish(ctx, args), /FORBIDDEN/);
  await fake.db.patch(user._id, {
    roleSlug: "editeur",
    sectionSlugs: ["editorial"],
  });
  await assert.rejects(publish(ctx, args), /FORBIDDEN/);
  const allowed = { ...args, categorySlug: "editorial" };
  await assert.rejects(
    publish(ctx, { ...allowed, heroMediaKey: "missing" }),
    /image/
  );
  await assert.rejects(
    publish(ctx, { ...allowed, authorSlug: "missing" }),
    /signature/
  );
  assert.equal(fake.all("articles").length, 0);
  assert.equal((await publish(ctx, allowed)).status, "published");
});

test("reject, reopen and resubmit preserves the manual decision workflow", async () => {
  const { ctx, fake, args } = await fixture();
  await handlerOf(reject)(ctx, { id: args.id, reason: "Date à compléter" });
  await handlerOf(reopen)(ctx, { id: args.id });
  assert.equal(fake.all("submissions")[0].status, "changes_requested");
  await assert.rejects(publish(ctx, args));
  await fake.db.patch(args.id, { status: "submitted" });
  assert.equal((await publish(ctx, args)).status, "published");
});

test("no publication into an inactive section or with incomplete content", async () => {
  const { ctx, fake, args } = await fixture();
  for (const categorySlug of ["archivee", "formation", "invalid"]) {
    await assert.rejects(publish(ctx, { ...args, categorySlug }), /rubrique/);
  }
  await fake.db.patch(args.id, { dek: " " });
  await assert.rejects(publish(ctx, args), /chapô/);
  assert.equal(fake.all("articles").length, 0);
});

test("a matching headline never overwrites an unrelated article", async () => {
  const { ctx, fake, args } = await fixture();
  fake.seed("articles", [
    { slug: "annonce-partenaire", title: "Article préexistant" },
  ]);
  assert.equal((await publish(ctx, args)).slug, "annonce-partenaire-2");
  assert.equal(fake.all("articles")[0].title, "Article préexistant");
});
