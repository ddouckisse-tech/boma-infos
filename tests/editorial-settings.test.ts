import { test } from "node:test";
import assert from "node:assert/strict";
import { createFakeDb, signedIn, handlerOf } from "./support/fake-convex";
import {
  saveAnnouncement,
  publicAnnouncement,
  saveByline,
} from "../convex/settings";
import { safeEditorialUrl, validateResources } from "../lib/editorial-links";
const setName = handlerOf<
  { slug?: string; name: string; role: string; bio: string },
  string
>(saveByline);
type Banner = {
  enabled: boolean;
  label: string;
  message: string;
  href: string;
};
const show = handlerOf<{ announcement: Banner }, null>(saveAnnouncement);
const read = handlerOf<Record<string, never>, Banner | null>(
  publicAnnouncement
);
test("Les signatures gardent leur identifiant et ne créent aucun compte", async () => {
  const fake = createFakeDb(),
    admin = signedIn(fake),
    profile = { name: "Service Culture", role: "Rédaction", bio: "" };
  const count = fake.all("users").length;
  const slug = await setName(admin, profile);
  assert.equal(
    await setName(admin, {
      ...profile,
      slug,
      name: "Service Culture et Livres",
    }),
    slug
  );
  assert.equal(fake.all("authors").length, 1);
  assert.equal(fake.all("users").length, count);
  await assert.rejects(
    setName(admin, { ...profile, name: "Service Culture et Livres" })
  );
});
test("Le bandeau privé reste invisible après désactivation et les non-administrateurs ne peuvent le publier", async () => {
  const fake = createFakeDb(),
    admin = signedIn(fake);
  const announcement = {
    enabled: true,
    message: "Ouverture des archives",
    label: "Infos",
    href: "https://example.org/",
  };
  assert.equal(await read(admin, {}), null);
  await show(admin, { announcement });
  assert.deepEqual(await read(admin, {}), announcement);
  await show(admin, { announcement: { ...announcement, enabled: false } });
  assert.equal(await read(admin, {}), null);
  await fake.db.patch(fake.all("users")[0]._id, { roleSlug: "editeur" });
  await assert.rejects(show(admin, { announcement }));
  await assert.rejects(setName(admin, { name: "Test", role: "", bio: "" }));
});
test("Les sources refusent les doublons, les liens actifs et les identifiants", () => {
  for (const bad of [
    "javascript:alert(1)",
    "data:text/html,test",
    "//example.org",
    "https://secret@example.org",
    "file:///tmp/x",
  ])
    assert.throws(() => safeEditorialUrl(bad));
  const r = { kind: "source" as const, title: "", url: "https://example.org" };
  assert.throws(() => validateResources([r, { ...r, url: r.url + "/" }]));
  assert.equal(validateResources([r])[0].title, "example.org");
});

test("Les cartes publiques distinguent les médias des sources et échappent les titres", async () => {
  const { ArticleResources } =
    await import("../components/custom/article-resources");
  const { createElement } = await import("react");
  const { renderToStaticMarkup } = await import("react-dom/server");
  const out = renderToStaticMarkup(
    createElement(ArticleResources, {
      items: [
        {
          kind: "source",
          title: "Texte officiel",
          url: "https://example.org/doc",
        },
        {
          kind: "video",
          title: "<script>test</script>",
          url: "https://example.org/v",
        },
        {
          kind: "image",
          title: "Photographie",
          url: "https://example.org/photo",
        },
        { kind: "related", title: "Non publié", url: "javascript:void(0)" },
      ],
    })
  );
  assert.ok(out.includes("Pour aller plus loin") && out.includes("Sources"));
  assert.ok(out.indexOf("Photographie") < out.indexOf("Texte officiel"));
  assert.equal(out.match(/noopener noreferrer/g)?.length, 3);
  assert.doesNotMatch(out, /<script>|javascript:/);
});
