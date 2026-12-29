import assert from "node:assert/strict";
import { test } from "node:test";
import type {
  FunctionArgs,
  FunctionReference,
  FunctionReturnType,
} from "convex/server";
import type { api } from "../convex/_generated/api";
import type { Id } from "../convex/_generated/dataModel";
import { decide } from "../convex/agents";
import * as journal from "../convex/journal";
import * as library from "../convex/library";
import * as newsroom from "../convex/newsroom";
import { createFakeDb, handlerOf, signedIn } from "./support/fake-convex";
import { seedReferenceTables } from "./support/journal-data";

// Run the actual Convex handlers against the same in-memory tables and
// storage. Only the newsroom has a session, the reader is anonymous.
function handler<F extends FunctionReference<"mutation" | "query">>(
  fn: unknown
) {
  return handlerOf<FunctionArgs<F>, FunctionReturnType<F>>(fn);
}
const upload = handler<typeof api.library.createUploaded>(
  library.createUploaded
);
const assets = handler<typeof api.library.publicAssets>(library.publicAssets);
const create = handler<typeof api.newsroom.create>(newsroom.create);
const save = handler<typeof api.newsroom.save>(newsroom.save);
const versions = handler<typeof api.newsroom.versions>(newsroom.versions);
const restore = handler<typeof api.newsroom.restoreVersion>(
  newsroom.restoreVersion
);
const changeStatus = handler<typeof api.newsroom.setStatus>(newsroom.setStatus);
const changeMany = handler<typeof api.newsroom.setStatusMany>(
  newsroom.setStatusMany
);
const article = handler<typeof api.journal.article>(journal.article);
const homepage = handler<typeof api.journal.homepage>(journal.homepage);

const story = {
  title: "Les quais du port d’Owendo",
  categorySlug: "editorial",
  authorSlug: "boma-infos",
};

async function setup(format: "jpeg" | "png" | "webp" = "jpeg") {
  const fake = createFakeDb();
  await seedReferenceTables(fake);
  const editor = signedIn(fake);
  const reader = { db: fake.db, storage: fake.storage };
  // The uploader sends the largest version first. The thumbnail can have a
  // different format, as on a browser with a PNG original and WebP support.
  const photo = {
    key: "port-boma",
    alt: "Les quais du port",
    caption: "Owendo",
    credit: "La rédaction",
    width: 3024,
    height: 4032,
    color: "#344556",
    renditions: [
      {
        format,
        w: 3024,
        h: 4032,
        bytes: 945120,
        storageId: "full" as Id<"_storage">,
      },
      {
        format: "webp" as const,
        w: 320,
        h: 427,
        bytes: 18450,
        storageId: "thumb" as Id<"_storage">,
      },
    ],
  };
  for (const file of photo.renditions) {
    fake.files.set(file.storageId, {
      size: file.bytes,
      contentType: `image/${file.format}`,
    });
  }
  return { fake, editor, reader, photo };
}

function draft(id: Id<"articles">): FunctionArgs<typeof api.newsroom.save> {
  return {
    ...story,
    id,
    dek: "Les quais d’Owendo se dévoilent en images.",
    body: [
      {
        type: "paragraph",
        text: "Les équipes du port présentent les installations aux visiteurs. ".repeat(
          4
        ),
      },
    ],
    feature: "lead",
    galleryMediaKeys: [],
    tags: [],
    keyPoints: [],
    seo: { description: "", keywords: [] },
  };
}

for (const [placement, format] of [
  ["couverture", "jpeg"],
  ["galerie", "png"],
  ["corps", "webp"],
] as const) {
  test(`publication manuelle avec une seule photo en ${placement} (${format})`, async () => {
    const { editor, reader, photo, fake } = await setup(format);
    const { key } = await upload(editor, photo);
    const id = await create(editor, story);
    const form = draft(id);
    if (placement === "couverture") form.heroMediaKey = key;
    if (placement === "galerie") form.galleryMediaKeys = [key];
    if (placement === "corps") form.body.push({ type: "image", mediaKey: key });
    const { slug } = await save(editor, { ...form, auto: true });
    const readPhotos = () => assets(reader, { articleSlugs: [slug] });
    assert.equal(await article(reader, { slug }), null);
    assert.equal((await homepage(reader, {})).lead, null);
    assert.deepEqual(await readPhotos(), []);

    await changeStatus(editor, { id, status: "published" });
    const published = await article(reader, { slug });
    const { lead } = await homepage(reader, {});
    assert.ok(published && lead);
    assert.equal(lead.slug, slug);
    for (const row of [published, lead]) {
      assert.equal(row.heroMediaKey ?? row.otherMediaKeys?.[0], key);
    }
    const files = await readPhotos();
    assert.deepEqual(
      (await article(reader, { slug, includeAssets: true }))?.assets,
      files
    );
    assert.deepEqual(
      (await homepage(reader, { includeAssets: true })).assets,
      files
    );
    assert.equal(files.length, 1);
    assert.equal(files[0].key, key);
    assert.equal(files[0].alt, photo.alt);
    assert.deepEqual(files[0].renditions, [
      {
        format: "webp",
        w: 320,
        h: 427,
        bytes: 18450,
        url: "https://files.test/thumb",
      },
      {
        format,
        w: 3024,
        h: 4032,
        bytes: 945120,
        url: "https://files.test/full",
      },
    ]);

    // A delayed autosave must never replace a manual publication.
    fake.resetReads();
    await assert.rejects(
      save(editor, { ...form, auto: true, title: "Ancienne saisie" }),
      /publié ou programmé/
    );
    assert.deepEqual(fake.writes, []);
    assert.deepEqual(await article(reader, { slug }), published);
    await changeStatus(editor, { id, status: "draft" });
    assert.equal(await article(reader, { slug, includeAssets: true }), null);
    assert.deepEqual(
      (await homepage(reader, { includeAssets: true })).assets,
      []
    );
    assert.equal(await article(reader, { slug }), null);
    assert.deepEqual(await readPhotos(), []);
  });
}

test("les publications individuelle et groupée écartent les textes vides et les photos disparues", async () => {
  const { fake, editor, reader, photo } = await setup();
  const { key } = await upload(editor, photo);
  const id = await create(editor, story);
  const form = { ...draft(id), heroMediaKey: key };
  const refuse = async (input: typeof form, reason: RegExp) => {
    const { slug } = await save(editor, input);
    await assert.rejects(
      changeStatus(editor, { id, status: "published" }),
      reason
    );
    assert.equal(
      await changeMany(editor, { ids: [id], status: "published" }),
      0
    );
    assert.equal(await article(reader, { slug }), null);
  };
  await refuse({ ...form, dek: "   " }, /chapô/);
  await refuse(
    { ...form, body: [{ type: "paragraph", text: " ".repeat(250) }] },
    /trop court/
  );
  for (const file of photo.renditions)
    await fake.storage.delete(file.storageId);
  await refuse(form, /photo/);
});

test("une photo incomplète ou de format incohérent ne rejoint pas la médiathèque", async () => {
  const { fake, editor, photo } = await setup("png");
  await assert.rejects(upload(editor, { ...photo, width: 1280 }), /dimensions/);
  fake.files.set("full", {
    size: photo.renditions[0].bytes,
    contentType: "image/jpeg",
  });
  await assert.rejects(upload(editor, photo), /incomplète/);
  fake.files.delete("full");
  await assert.rejects(upload(editor, photo), /incomplète/);
  assert.deepEqual(fake.all("media"), []);
});

for (const status of ["published", "scheduled"] as const) {
  const label = status === "published" ? "publié" : "programmé";
  test(`un article ${label} refuse une modification ou une restauration incomplète`, async () => {
    const { fake, editor, photo } = await setup();
    const { key } = await upload(editor, photo);
    const id = await create(editor, story);
    const form = { ...draft(id), heroMediaKey: key };
    await save(editor, form);
    const [emptyDraft] = await versions(editor, { id });
    await changeStatus(editor, {
      id,
      status,
      ...(status === "scheduled" ? { publishAt: Date.now() + 3_600_000 } : {}),
    });

    fake.resetReads();
    await assert.rejects(save(editor, { ...form, title: " " }), /titre/);
    await assert.rejects(save(editor, { ...form, dek: "\n" }), /chapô/);
    await assert.rejects(save(editor, { ...form, body: [] }), /trop court/);
    await assert.rejects(save(editor, { ...form, heroMediaKey: "" }), /photo/);
    await assert.rejects(restore(editor, { id: emptyDraft._id }), /chapô/);
    assert.deepEqual(
      fake.writes,
      [],
      "aucune écriture, même dans l’historique"
    );
    await save(editor, { ...form, heroMediaKey: "port-owendo" });
    const [oldCover] = await versions(editor, { id });
    for (const file of photo.renditions)
      await fake.storage.delete(file.storageId);
    fake.resetReads();
    await assert.rejects(restore(editor, { id: oldCover._id }), /photo/);
    assert.deepEqual(fake.writes, []);
    assert.equal((await fake.db.get(id))?.heroMediaKey, "port-owendo");
  });
}

test("restaurer une version restitue la couverture, l’ordre de la galerie et les usages des médias", async () => {
  const { fake, editor, reader, photo } = await setup();
  const { key } = await upload(editor, photo);
  const id = await create(editor, story);
  const original = {
    ...draft(id),
    heroMediaKey: key,
    galleryMediaKeys: ["port-owendo", "libreville-baie"],
  };
  const { slug } = await save(editor, original);
  await changeStatus(editor, { id, status: "published" });
  await save(editor, { ...draft(id), galleryMediaKeys: ["transgabonais"] });
  assert.deepEqual(await assets(reader, { articleSlugs: [slug] }), []);
  const [snapshot] = await versions(editor, { id });
  await restore(editor, { id: snapshot._id });
  const result = await article(reader, { slug });
  assert.equal(result?.heroMediaKey, key);
  assert.deepEqual(result?.galleryMediaKeys, original.galleryMediaKeys);
  assert.deepEqual(
    fake
      .all("mediaUsages")
      .map((row) => row.mediaKey)
      .sort(),
    [key, ...original.galleryMediaKeys].sort()
  );
  assert.equal((await assets(reader, { articleSlugs: [slug] }))[0].key, key);

  // The snapshot created by restore itself must also restore a missing
  // cover when the story had a gallery only.
  const [beforeRestore] = await versions(editor, { id });
  await restore(editor, { id: beforeRestore._id });
  const galleryOnly = await article(reader, { slug });
  assert.ok(galleryOnly);
  assert.equal(galleryOnly.heroMediaKey, undefined);
  assert.deepEqual(galleryOnly.galleryMediaKeys, ["transgabonais"]);
});

test("les anciennes versions sans champ photos préservent les images actuelles", async () => {
  const { fake, editor, reader, photo } = await setup();
  const { key } = await upload(editor, photo);
  const id = await create(editor, story);
  const form = {
    ...draft(id),
    heroMediaKey: key,
    galleryMediaKeys: ["port-owendo"],
  };
  const { slug } = await save(editor, form);
  await changeStatus(editor, { id, status: "published" });
  const [legacyId] = fake.seed("articleVersions", [
    {
      articleId: id,
      at: 1,
      authorSubject: "user-admin",
      authorName: "Recette",
      label: "Enregistrement",
      title: "Titre antérieur",
      dek: form.dek,
      body: form.body,
      status: "published",
    },
  ]);
  await restore(editor, { id: legacyId as Id<"articleVersions"> });
  const restored = await article(reader, { slug });
  assert.equal(restored?.title, "Titre antérieur");
  assert.equal(restored?.heroMediaKey, key);
  assert.deepEqual(restored?.galleryMediaKeys, form.galleryMediaKeys);
});

test("une suggestion ne remplace ni les photos, ni un texte modifié, ni une édition validée", async () => {
  const { fake, editor } = await setup();
  const id = await create(editor, story);
  const form = draft(id);
  form.body.push({ type: "image", mediaKey: "port-owendo" });
  const result = await save(editor, form);
  const approve = handler<typeof api.agents.decide>(decide);
  async function check(field: string, createdAt: number, message: RegExp) {
    const [proposal] = fake.seed("agentSuggestions", [
      {
        agentKey: "relecture",
        targetType: "article",
        targetId: id,
        status: "pending",
        field,
        proposed: "Texte suggéré",
        createdAt,
      },
    ]);
    const decision = await approve(editor, {
      id: proposal as Id<"agentSuggestions">,
      accept: true,
    });
    assert.equal(decision.applied, false);
    assert.match(decision.message, message);
    assert.equal(fake.all("agentSuggestions").at(-1)?.status, "pending");
    assert.equal(fake.all("articles")[0].title, story.title);
    assert.deepEqual(fake.all("articles")[0].body, form.body);
  }
  await check("interview", result.updatedAt, /illustrations/);
  await check("title", result.updatedAt - 1, /changé/);
  await changeStatus(editor, {
    id,
    status: "scheduled",
    publishAt: Date.now() + 60_000,
  });
  await check("title", Date.now(), /éditeur/);
  await changeStatus(editor, { id, status: "published" });
  await check("title", Date.now(), /éditeur/);
});

test("Les liens sont réservés au brouillon avant publication et conservés dans les versions", async () => {
  const { editor, reader, photo } = await setup();
  const { key } = await upload(editor, photo);
  const id = await create(editor, story);
  const resources = [
    {
      kind: "source" as const,
      title: "Document original",
      url: "https://example.org/doc",
    },
    {
      kind: "video" as const,
      title: "Visite",
      url: "https://example.org/video",
    },
  ];
  const form = { ...draft(id), heroMediaKey: key, resources };
  const { slug } = await save(editor, form);
  assert.equal(await article(reader, { slug }), null);
  await changeStatus(editor, { id, status: "published" });
  assert.deepEqual((await article(reader, { slug }))?.resources, resources);
  await save(editor, { ...form, resources: [] });
  assert.deepEqual((await article(reader, { slug }))?.resources, []);
  const history = await versions(editor, { id });
  await restore(editor, { id: history[0]._id });
  assert.deepEqual((await article(reader, { slug }))?.resources, resources);
});

test("la médiathèque accepte exactement 5 Mo par image et contrôle la taille réelle", async () => {
  for (const extra of [0, 1]) {
    const { fake, editor, photo } = await setup("jpeg");
    const limit = 5 * 1024 * 1024;
    photo.renditions[0].bytes = limit;
    fake.files.set("full", { size: limit + extra, contentType: "image/jpeg" });
    if (extra) {
      await assert.rejects(upload(editor, photo), /IMAGE_TOO_LARGE/);
      assert.equal(fake.all("media").length, 0);
    } else {
      await upload(editor, photo);
      assert.equal(fake.all("media").length, 1);
    }
  }
});

test("the approved revision and its sources go live together, exactly once", async () => {
  const { fake, editor, reader, photo } = await setup();
  const { key } = await upload(editor, photo);
  const id = await create(editor, story);
  const expectedUpdatedAt = Number(fake.all("articles")[0].updatedAt);
  const form = {
    ...draft(id),
    heroMediaKey: key,
    expectedUpdatedAt,
    publish: true,
    resources: [
      {
        kind: "source" as const,
        title: "Communiqué",
        url: "https://example.org/",
      },
    ],
  };
  const result = await save(editor, form);
  const first = fake.all("articles")[0];
  assert.equal(first.status, "published");
  assert.deepEqual(first.resources, form.resources);
  assert.equal((await homepage(reader, {})).lead?.slug, result.slug);
  assert.ok(result.updatedAt > expectedUpdatedAt);
  await assert.rejects(save(editor, form), /autre version/);
  assert.equal(fake.all("articles").length, 1);
  const publishedAt = first.publishedAt;
  await save(editor, {
    ...form,
    expectedUpdatedAt: result.updatedAt,
    title: "Mise à jour des quais",
  });
  assert.equal(fake.all("articles")[0].publishedAt, publishedAt);
  assert.equal(
    (await article(reader, { slug: result.slug }))?.title,
    "Mise à jour des quais"
  );
});

test("a missing photo, bad signature, stale section or source cannot publish a draft", async () => {
  const { fake, editor, photo } = await setup();
  const { key } = await upload(editor, photo);
  const id = await create(editor, story);
  const form = {
    ...draft(id),
    heroMediaKey: key,
    expectedUpdatedAt: Number(fake.all("articles")[0].updatedAt),
    publish: true,
  };
  for (const change of [
    { auto: true },
    { expectedUpdatedAt: undefined },
    { categorySlug: "archivee" },
    { subCategorySlug: "leader" },
    { authorSlug: "absent" },
    { heroMediaKey: "absente" },
    { galleryMediaKeys: ["indisponible"] },
    { title: "  " },
    {
      resources: [
        { kind: "source" as const, title: "Source", url: "javascript:void(0)" },
      ],
    },
  ]) {
    await assert.rejects(save(editor, { ...form, ...change }));
    assert.equal(fake.all("articles")[0].status, "draft");
    assert.equal(fake.all("articles")[0].updatedAt, form.expectedUpdatedAt);
  }
});

test("an older tab cannot overwrite another editor’s changes on save or publish", async () => {
  const { fake, editor, photo } = await setup();
  const { key } = await upload(editor, photo);
  const id = await create(editor, story);
  const form = {
    ...draft(id),
    heroMediaKey: key,
    expectedUpdatedAt: Number(fake.all("articles")[0].updatedAt),
  };
  await save(editor, { ...form, title: "Autre onglet", auto: true });
  await assert.rejects(save(editor, { ...form, auto: true }), /autre version/);
  await assert.rejects(
    save(editor, { ...form, publish: true }),
    /autre version/
  );
  assert.equal(fake.all("articles")[0].title, "Autre onglet");
  assert.equal(fake.all("articles")[0].status, "draft");
});

test("the confirm button rechecks the session and section even after an accepted draft", async () => {
  const { fake, editor, reader, photo } = await setup();
  const { key } = await upload(editor, photo);
  const id = await create(editor, story);
  const fields = { ...draft(id), heroMediaKey: key };
  const { updatedAt, slug } = await save(editor, { ...fields, auto: true });
  const submit = { ...fields, expectedUpdatedAt: updatedAt, publish: true };
  const expired = { ...editor, runQuery: async () => null };
  await assert.rejects(save(expired, submit), /UNAUTHENTICATED/);
  const profile = fake.all("users")[0];
  await fake.db.patch(profile._id, {
    roleSlug: "editeur",
    sectionSlugs: ["tribune"],
  });
  await assert.rejects(save(editor, submit), /FORBIDDEN/);
  await fake.db.patch(profile._id, { roleSlug: "lecteur" });
  await assert.rejects(save(editor, submit), /FORBIDDEN/);
  assert.equal(await article(reader, { slug }), null);
  assert.equal(fake.all("articles")[0].updatedAt, updatedAt);
});
