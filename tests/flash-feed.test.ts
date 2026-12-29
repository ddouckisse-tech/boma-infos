import { test } from "node:test";
import assert from "node:assert/strict";
import { createFakeDb, signedIn, handlerOf } from "./support/fake-convex";
import {
  initializeFlashFeed,
  saveFlashFeed,
  publicFlashFeed,
  flashEditor,
  saveAnnouncement,
  publicAnnouncement,
  save,
} from "../convex/settings";
import type { FlashFeed, FlashItem } from "../convex/model/content";

const initialize = handlerOf<{ titles: string[] }, boolean>(
  initializeFlashFeed
);
const write = handlerOf<FlashFeed, FlashFeed>(saveFlashFeed);
const editor = handlerOf<Record<string, never>, FlashFeed>(flashEditor);
const read = handlerOf<
  Record<string, never>,
  { message: string; href: string }[]
>(publicFlashFeed);
const oldRead = handlerOf<Record<string, never>, FlashItem | null>(
  publicAnnouncement
);
const oldWrite = handlerOf<
  { announcement: FlashItem & { label: string } },
  null
>(saveAnnouncement);
const titles = [
  "Actualité de l'agence",
  "Suite de l'enquête",
  "Les départs de décembre",
];
const item = (message: string, href = "") => ({ message, href, enabled: true });

test("Initialisation, classement, modification, masquage et suppression définitive du dernier flash", async () => {
  const db = createFakeDb(),
    admin = signedIn(db);
  assert.deepEqual(await read(admin, {}), []);
  assert.equal(await initialize(admin, { titles }), true);
  assert.equal(await initialize(admin, { titles }), false);
  assert.deepEqual(
    await read(admin, {}),
    titles.map((message) => ({ message, href: "" }))
  );
  const initial = await editor(admin, {});
  const moved = await write(admin, {
    ...initial,
    items: [
      initial.items[2],
      item(" Article   corrigé ", "https://example.org"),
      { ...initial.items[1], enabled: false },
    ],
  });
  assert.deepEqual(await read(admin, {}), [
    { message: titles[2], href: "" },
    { message: "Article corrigé", href: "https://example.org/" },
  ]);
  assert.equal((await oldRead(admin, {}))?.message, titles[2]);
  assert.equal((await editor(admin, {})).items.length, 3);
  const paused = await write(admin, { ...moved, enabled: false });
  assert.deepEqual(await read(admin, {}), []);
  assert.equal(await oldRead(admin, {}), null);
  const resumed = await write(admin, { ...paused, enabled: true });
  assert.equal((await read(admin, {})).length, 2);
  const empty = await write(admin, { ...resumed, items: [] });
  assert.equal(empty.enabled, false);
  assert.equal(await initialize(admin, { titles }), false);
  assert.deepEqual(await read(admin, {}), []);
  assert.equal(db.all("auditLog").length, 5);
  assert.equal(db.all("articles").length, 0);
});
test("Les droits de rédaction et les écritures concurrentes ne permettent pas d’écraser la liste", async () => {
  const db = createFakeDb(),
    admin = signedIn(db);
  await initialize(admin, { titles });
  const feed = await editor(admin, {});
  await write(admin, { ...feed, items: feed.items.concat(item("Ajout")) });
  await assert.rejects(write(admin, feed), /changé/);
  await assert.rejects(
    oldWrite(admin, {
      announcement: { ...item("Ancien onglet"), label: "Annonce" },
    }),
    /Flash info/
  );
  await db.db.patch(db.all("users")[0]._id, { roleSlug: "editeur" });
  await assert.rejects(editor(admin, {}));
  await assert.rejects(write(admin, { ...feed, revision: 2 }));
  assert.equal((await read(admin, {})).length, 4);
});
test("Données invalides refusées avant écriture, aucun titre privé exposé", async () => {
  const db = createFakeDb(),
    admin = signedIn(db);
  const feed = await editor(admin, {});
  for (const items of [
    [item("  ")],
    [item("A".repeat(241))],
    [item("A"), item(" a ")],
    [item("A", "javascript:void(0)")],
    [item("A", "https://secret@example.org")],
    Array.from({ length: 31 }, (_, i) => item(String(i))),
  ]) {
    await assert.rejects(write(admin, { ...feed, enabled: true, items }));
  }
  assert.equal(db.all("auditLog").length, 0);
  const result = await write(admin, {
    ...feed,
    enabled: true,
    items: [{ ...item("A".repeat(240)), enabled: false }],
  });
  assert.equal(result.enabled, false);
  assert.deepEqual(await read(admin, {}), []);
  assert.equal((await editor(admin, {})).items.length, 1);
});
test("Une ancienne annonce est préservée avec sa visibilité et le reste des réglages", async () => {
  const db = createFakeDb(),
    admin = signedIn(db);
  await oldWrite(admin, {
    announcement: {
      ...item("Interne", "https://example.org/"),
      label: "Actu",
      enabled: false,
    },
  });
  await initialize(admin, { titles });
  const { items } = await editor(admin, {});
  assert.deepEqual(items.at(-1), {
    ...item("Interne", "https://example.org/"),
    enabled: false,
  });
  assert.equal((await read(admin, {})).length, 3);
  await handlerOf(save)(admin, {
    siteName: "BOMA Infos",
    agentsMonthlyCapMicros: 5000,
    agentsAlertRatio: 0.7,
  });
  assert.deepEqual((await editor(admin, {})).items, items);
  assert.equal(db.all("settings").length, 1);
});
