import test from "node:test";
import assert from "node:assert/strict";
import { language, readLanguage, setLanguage, t, translateMarkup } from "./i18n.js";

test("Spanish is the fallback for missing, invalid or inaccessible preferences", () => {
  for (const value of [null, "fr", "es"]) assert.equal(readLanguage({ getItem: () => value }), "es");
  assert.equal(readLanguage({ getItem() { throw Error(); } }), "es");
  assert.equal(setLanguage("fr", {}), false);
  assert.equal(setLanguage("en", { setItem() { throw Error(); } }), false);
  assert.equal(language, "es");
});

test("switch markup and accessible labels both ways without translating session data", () => {
  const values = new Map();
  const storage = { getItem: key => values.get(key), setItem: (key, value) => values.set(key, value) };
  const label = { nodeType: 3, data: " Nueva sesión " };
  const attributes = new Map([["aria-label", "Configuración"]]);
  const element = { childNodes: [label], getAttribute: key => attributes.get(key), setAttribute: (key, value) => attributes.set(key, value) };
  const refresh = translateMarkup({ querySelectorAll: () => [element] });
  const session = { nodeType: 3, data: "Nueva sesión" };
  element.childNodes.push(session);
  assert.ok(setLanguage("en", storage));
  refresh();
  assert.equal(readLanguage(storage), "en");
  assert.equal(label.data, " New session ");
  assert.equal(attributes.get("aria-label"), "Settings");
  assert.equal(session.data, "Nueva sesión");
  assert.equal(t("Buscar / Comandos"), "Search / Commands");
  assert.ok(setLanguage("es", storage));
  refresh();
  assert.equal(label.data, " Nueva sesión ");
  assert.equal(attributes.get("aria-label"), "Configuración");
  assert.equal(readLanguage(storage), "es");
});
