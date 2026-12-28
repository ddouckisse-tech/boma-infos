import assert from "node:assert/strict";
import { test } from "node:test";
import {
  analyse,
  BUDGETS,
  imageRequests,
  summarizeAssets,
} from "../scripts/check-budget";

test("the mobile photo transfer uses the actual slot size and counts the preload once", () => {
  const srcset = "/small.webp 320w, /medium.webp 768w, /original.jpg 3200w";
  const sizes = "(min-width: 720px) 656px, calc(100vw - 2rem)";
  const unresolved: string[] = [];
  const requests = imageRequests(
    `<link rel="preload" as="image" imageSrcSet="${srcset}" imageSizes="${sizes}">
    <picture data-editorial="true">
      <source media="(min-width: 1024px)" type="image/webp" srcset="/desktop.webp 1920w">
      <img src="/original.jpg" srcSet="${srcset}" sizes="${sizes}">
    </picture>
    <picture data-editorial="true"><source type="image/webp" srcset="${srcset}" sizes="96px"><img src="/original.jpg"></picture>
    <picture><source type="image/avif" srcset="/ad-320.avif 320w, /ad-1280.avif 1280w" sizes="96px"><img src="/ad.webp"></picture>`,
    unresolved
  );
  assert.deepEqual(unresolved, []);
  assert.deepEqual(
    [...requests],
    [
      ["/medium.webp", "photo"],
      ["/small.webp", "photo"],
      ["/ad-1280.avif", "image"],
    ]
  );
});

test("a photo shared with an ad remains budgeted, even if it is preloaded", () => {
  const requests = imageRequests(
    `<link rel="preload" as="image" href="/shared.jpg">
    <picture data-editorial="true"><img src="/shared.jpg"></picture>
    <picture><img src="/shared.jpg"></picture>`,
    []
  );
  assert.deepEqual([...requests], [["/shared.jpg", "image"]]);
});

test("editorial photos remain in total transfers but do not penalise page limits", () => {
  const photos = Array.from({ length: 60 }, (_, i) => ({
    url: `/photo-${i}.jpg`,
    kind: "photo",
    bytes: 2 * 1024 * 1024,
  }));
  const totals = summarizeAssets([
    ...photos,
    { url: "/app.js", kind: "js", bytes: 180 * 1024 },
    { url: "/ad.webp", kind: "image", bytes: 420 * 1024 },
  ]);
  assert.equal(totals.requests, 62);
  assert.equal(totals.editorialRequests, 60);
  assert.equal(totals.budgetRequests, 2);
  assert.equal(totals.editorialBytes, 120 * 1024 * 1024);
  assert.equal(totals.totalBytes, totals.editorialBytes + 600 * 1024);
  assert.equal(totals.budgetBytes, BUDGETS.homeWeightKb * 1024);
  assert.ok(totals.budgetBytes > BUDGETS.articleWeightKb * 1024);
  assert.equal(totals.javascriptBytes, BUDGETS.javascriptKb * 1024);
});

test("unresolved editorial URLs still fail the build check", async () => {
  const report = await analyse(
    "/",
    "",
    `<picture data-editorial="true"><img src="/medias/missing-photo-test.jpg"></picture>
     <picture data-editorial="true"><img srcSet="malformed 0w"></picture>
     <picture data-editorial="true"><img src="/medias/port-owendo-768.avif"></picture>`
  );
  assert.deepEqual(report.unresolved.sort(), [
    "/medias/missing-photo-test.jpg",
    "image sans URL ou srcset valide",
  ]);
  assert.equal(report.editorialRequests, 1);
  assert.ok(report.editorialBytes > 0);
});
