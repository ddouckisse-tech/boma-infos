import assert from "node:assert/strict";
import { test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { PreferencesProvider } from "../components/providers/preferences-provider";
import { SearchDialog } from "../components/custom/search-dialog";
import { SearchForm } from "../components/custom/search-form";
import {
  SEARCH_MAX,
  searchQuery,
  searchResultHref,
  searchTerm,
} from "../lib/public-search";

test("la recherche borne les mots-clés sans couper de caractère astral", () => {
  assert.equal(searchTerm(null), "");
  assert.equal(searchQuery(" x ", "en"), "");
  assert.equal(searchQuery("    ", "fr"), "");
  assert.equal(searchTerm(" é ".repeat(100)).length <= SEARCH_MAX, true);
  assert.equal(searchTerm("a".repeat(150)), "a".repeat(120));
  assert.equal(searchTerm("a".repeat(119) + "📷"), "a".repeat(119));
  assert.equal(searchTerm("a".repeat(118) + "📷"), "a".repeat(118) + "📷");
});

test("l’URL identifie la saisie et la langue sans confondre les paramètres", () => {
  const phrase = "État & marchés + C#";
  const query = searchQuery(` ${phrase} `, "en");
  assert.notEqual(query, searchQuery(phrase, "fr"));
  assert.notEqual(query, searchQuery("État", "en"));
  assert.deepEqual(Object.fromEntries(new URLSearchParams(query)), {
    lang: "en",
    q: phrase,
  });
  assert.equal(
    searchResultHref("port", "fr", "en"),
    "/article/port?original=1"
  );
  assert.equal(searchResultHref("port", "en", "en"), "/en/article/port");
  assert.equal(searchResultHref("port", "fr", "fr"), "/article/port");
});

test("le dialogue et les deux formulaires GET imposent la même longueur et conservent la langue", () => {
  const html = renderToStaticMarkup(
    <PreferencesProvider>
      <SearchDialog />
      <SearchForm />
    </PreferencesProvider>
  );
  assert.match(html, /href="\/recherche"/);
  assert.match(html, /aria-keyshortcuts="Control\+k Meta\+k"/);
  assert.equal(html.match(/action="\/recherche"/g)?.length, 3);
  assert.equal(html.match(/name="lang"/g)?.length, 3);
  assert.match(html, /name="lang" value="en"/);
  assert.equal(html.match(/minLength="2"/gi)?.length, 3);
  assert.equal(html.match(/maxLength="120"/gi)?.length, 3);
  assert.equal(html.match(/enterKeyHint="search"/gi)?.length, 3);
});
