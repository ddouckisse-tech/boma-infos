import assert from "node:assert/strict";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import { NextRequest, type NextFetchEvent } from "next/server";
import { PREFERENCES_SCRIPT } from "../lib/preferences";
import { proxy } from "../proxy";

test("a legacy reader cookie cannot rewrite high-resolution photo URLs", () => {
  const request = new NextRequest(
    "https://journal.example/medias/port-owendo-1280.avif",
    { headers: { cookie: "bomainfos-eco=1", "save-data": "on" } }
  );
  const response = proxy(request, {} as NextFetchEvent);
  assert.equal(response.headers.get("x-middleware-rewrite"), null);
  assert.equal(response.headers.get("location"), null);
});

test("returning readers keep their theme and language without the old image limit", () => {
  const storage = new Map([
    ["bomainfos.data-saver", "1"],
    ["bomainfos.theme", "dark"],
    ["bomainfos.locale", "en"],
  ]);
  const dataset: Record<string, string> = {};
  const cookies: string[] = [];
  runInNewContext(PREFERENCES_SCRIPT, {
    localStorage: {
      getItem: (key: string) => storage.get(key),
      removeItem: (key: string) => storage.delete(key),
    },
    document: {
      documentElement: { dataset, style: {}, classList: { toggle() {} } },
      get cookie() {
        return "bomainfos-eco=1";
      },
      set cookie(value: string) {
        cookies.push(value);
      },
      createElement: () => ({}),
      head: { appendChild() {} },
    },
    window: {},
  });
  assert.equal(dataset.theme, "dark");
  assert.equal(dataset.locale, "en");
  assert.equal(dataset.dataSaver, undefined);
  assert.equal(storage.has("bomainfos.data-saver"), false);
  assert.equal(storage.size, 2);
  assert.ok(cookies.some((value) => /^bomainfos-eco=;.*Max-Age=0/.test(value)));
});
