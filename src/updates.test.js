import test from "node:test";
import assert from "node:assert/strict";
import { verification } from "./updates.js";

test("verifica la versión solicitada o una posterior, incluso sin red", () => {
  assert.match(verification({ installed: "0.180.0" }, "0.180.0", 0), /verificada/);
  assert.match(verification({ installed: "2.1.10" }, "2.1.9", 0), /verificada/);
});

test("no confunde un proceso exitoso con una actualización verificada", () => {
  assert.match(verification({ installed: "0.99.0" }, "0.180.0", 0), /Sigue instalada/);
  assert.match(verification(null, "2.1.10", 0), /No se pudo verificar/);
  assert.match(verification({ installed: "2.1.10" }, "2.1.10", 1), /error/);
});
