import assert from "node:assert/strict";
import { test } from "node:test";
import { ConvexProvider, ConvexReactClient } from "convex/react";
import { createElement, useState } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  ArticlePreview,
  usePreviewPhotos,
} from "../components/custom/article-preview";
import {
  editGallery,
  galleryKeys,
  inlinePhotoKeys,
  movePhoto,
  photoKeys,
  publicationChecks,
  requiresExplicitSave,
} from "../components/custom/article-publication";

const story = {
  title: "L’ouverture du marché",
  dek: "Les premiers étals ouvrent cette semaine.",
  heroMediaKey: "une",
  body: [{ type: "paragraph", text: "x".repeat(200) }],
  galleryMediaKeys: [],
} as const;

test("le contrôle suit le seuil du serveur et signale les champs manquants", () => {
  assert.ok(publicationChecks(story).every(({ ready }) => ready));
  const incomplete = publicationChecks({
    ...story,
    title: " ",
    dek: "\n",
    heroMediaKey: "",
    body: [{ type: "paragraph", text: "x".repeat(199) + " " }],
  });
  assert.deepEqual(
    incomplete.filter(({ ready }) => !ready).map(({ target }) => target),
    ["titre", "photo", "chapo", "corps"]
  );
});

test("l’aperçu ordonne les photos sans doublon et accepte l’image du texte", () => {
  const illustrated = {
    ...story,
    body: [
      ...story.body,
      { type: "image", mediaKey: "marché" },
      {
        type: "video",
        posterMediaKey: "affiche",
        src: "/visite.mp4",
        title: "Visite",
      },
    ],
    galleryMediaKeys: ["marché", "autre", ""],
  } as const;
  assert.deepEqual(
    [...inlinePhotoKeys(illustrated.body)],
    ["marché", "affiche"]
  );
  assert.deepEqual(photoKeys(illustrated), [
    "une",
    "marché",
    "affiche",
    "autre",
  ]);
  assert.ok(
    publicationChecks({
      ...illustrated,
      heroMediaKey: "",
      galleryMediaKeys: [],
    }).every(({ ready }) => ready)
  );
  assert.deepEqual(
    photoKeys({ ...story, heroMediaKey: "", galleryMediaKeys: ["photo"] }),
    ["photo"]
  );
});

test("un article en ligne ou programmé ne doit jamais être enregistré à la frappe", () => {
  assert.equal(requiresExplicitSave("published"), true);
  assert.equal(requiresExplicitSave("scheduled"), true);
  assert.equal(requiresExplicitSave("draft"), false);
});

test("l’aperçu reste stable au deuxième rendu, avec ou sans photo importée", async () => {
  const client = new ConvexReactClient("https://test-123.convex.cloud");

  // Trigger a second render of the same hook without a browser or a network
  // connection. A single static render misses Convex subscription loops.
  function PreviewProbe({ cover }: { cover: string }) {
    const [first, setFirst] = useState(true);
    const { loading, keys } = usePreviewPhotos({
      ...story,
      heroMediaKey: cover,
    });
    if (first) setFirst(false);
    return [first ? "initial" : "stable", keys[0], loading].join("/");
  }

  try {
    const render = (cover: string) =>
      renderToStaticMarkup(
        createElement(
          ConvexProvider,
          { client },
          createElement(PreviewProbe, { cover })
        )
      );
    assert.equal(render("port-owendo"), "stable/port-owendo/false");
    assert.equal(render("photo-importee"), "stable/photo-importee/true");
  } finally {
    await client.close();
  }
});

test("l’aperçu conserve les proportions et montre chaque photo de galerie une seule fois", async () => {
  // Rendering only, no effects or network requests.
  const client = new ConvexReactClient("https://test-123.convex.cloud");
  try {
    const html = renderToStaticMarkup(
      createElement(
        ConvexProvider,
        { client },
        createElement(ArticlePreview, {
          open: true,
          onClose: () => {},
          article: {
            ...story,
            heroMediaKey: "port-owendo",
            body: [{ type: "image", mediaKey: "libreville-baie" }],
            galleryMediaKeys: [
              "port-owendo",
              "libreville-baie",
              "transgabonais",
              "transgabonais",
            ],
            keyPoints: [],
            isPartner: false,
          },
          confirmation: {
            label: "Publier maintenant",
            busy: false,
            onConfirm: () => {},
          },
        })
      )
    );
    assert.equal(html.match(/<img\b/g)?.length, 3);
    assert.equal(html.match(/object-contain/g)?.length, 3);
    assert.ok(html.includes('src="/medias/port-owendo-1280.webp"'));
    assert.ok(html.includes('src="/medias/libreville-baie-1280.webp"'));
    assert.ok(html.includes('src="/medias/transgabonais-1280.webp"'));
    assert.ok(html.indexOf("Galerie photos") > html.indexOf("libreville-baie"));
    assert.match(html, /Publier maintenant/);
  } finally {
    await client.close();
  }
});

test("la galerie peut être enrichie, remplacée, retirée et réordonnée sans doublon", () => {
  const article = {
    ...story,
    body: [{ type: "image", mediaKey: "dans-texte" }],
    galleryMediaKeys: ["une", "dans-texte", "port", "port", "ville"],
  } as const;
  assert.deepEqual(galleryKeys(article), ["port", "ville"]);
  assert.deepEqual(editGallery(article, 2, "forêt"), [
    "port",
    "ville",
    "forêt",
  ]);
  assert.deepEqual(editGallery(article, 1, "forêt"), ["port", "forêt"]);
  assert.deepEqual(editGallery(article, 0, ""), ["ville"]);
  for (const duplicate of ["une", "dans-texte", "port"]) {
    assert.equal(editGallery(article, 1, duplicate), null);
  }
  const gallery = galleryKeys(article);
  assert.deepEqual(movePhoto(gallery, 1, -1), ["ville", "port"]);
  assert.deepEqual(movePhoto(gallery, 0, 1), ["ville", "port"]);
  assert.deepEqual(movePhoto(gallery, 1, 1), gallery);
  assert.deepEqual(gallery, ["port", "ville"]);
});

test("editor errors stay actionable, without disclosing Convex internals", async () => {
  const { humanError } = await import("../lib/private");
  for (const code of ["EDITOR_VALIDATION", "MEDIA_VALIDATION"])
    assert.equal(
      humanError({ data: { code, message: "Choisissez une rubrique." } }),
      "Choisissez une rubrique."
    );
  assert.match(humanError({ data: "UNAUTHENTICATED" }), /session a expiré/);
  const message = humanError(
    new Error(
      "[CONVEX M(newsroom:save)] [Request ID: 123abc] Server Error Called by client"
    )
  );
  assert.match(message, /123abc/);
  assert.doesNotMatch(message, /newsroom|CONVEX|Server Error|Called by client/);
});
