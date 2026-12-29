import test from "node:test";
import assert from "node:assert/strict";
import { lastCodexPrompt, locatePrompt, responsePreview, visiblePrompt } from "./prompt-history.js";

function screen(lines, cursorY = 0, cursorX = 20) {
  const rows = lines.map(value => ({
    isWrapped: Array.isArray(value),
    translateToString: trim => trim ? String(value).trimEnd() : String(value),
  }));
  const active = { baseY: 0, cursorX, cursorY, length: rows.length, getLine: i => rows[i] };
  return { buffer: { active } };
}

test("Sólo la entrada visible al enviar, sin sugerencias, permisos ni contraseñas", () => {
  for (const text of ["", "Contraseña:", "Password: ", "Allow this?", "› /model"]) {
    assert.equal(visiblePrompt(screen([text]), "codex"), undefined);
  }
  assert.equal(visiblePrompt(screen(["› Explain this code"], 0, 2), "codex"), undefined);
  assert.equal(visiblePrompt(screen(["PS C:\\mi proyecto> git status"]), "shell").text, "git status");
  assert.equal(visiblePrompt(screen(["C:\\mi proyecto>dir"]), "cmd").text, "dir");
  assert.equal(visiblePrompt(screen(["martin@host:~/src$ pwd"]), "shell").text, "pwd");
});

test("Reconstruye líneas envueltas y respeta los saltos que dibuja el agente", () => {
  const term = screen(["› Ajustá el bo", ["rde del campo "], ["de texto"]], 2);
  assert.equal(visiblePrompt(term, "codex").text, "Ajustá el borde del campo de texto");
  const lines = screen(["› Revisá el plan", "  y las pruebas"], 1);
  assert.equal(visiblePrompt(lines, "codex").text, "Revisá el plan\ny las pruebas");
});

test("La respuesta termina antes del siguiente mensaje y conserva palabras envueltas", () => {
  const { active } = screen(["› Hola", "• Texto de ejem", ["plo"], "", "› Hola", "• Segundo", "› "]).buffer;
  assert.equal(responsePreview(active, "codex", 0), "Texto de ejemplo");
  assert.equal(responsePreview(active, "codex", 4), "Segundo");
  assert.equal(locatePrompt(active, "codex", "Hola", 1), 0);
  assert.equal(locatePrompt(active, "codex", "Hola", 5), 4);
  assert.equal(locatePrompt(active, "codex", "Otra cosa", 5), undefined);
});

test("El pie de Codex y los separadores no son respuestas", () => {
  const { active } = screen(["› Hola", "────", "  Context 27% used", "  ? for shortcuts"]).buffer;
  assert.equal(responsePreview(active, "codex", 0), "");
});

test("Codex mueve el texto pegado por encima del editor al enviar", () => {
  const empty = screen(["", "› Ask Codex to do anything", "  Context 0% used"], 1, 2);
  assert.equal(lastCodexPrompt(empty.buffer.active), undefined);
  const { active } = screen([
    "› Anterior", "• Listo", "", "› Revisá esta carpeta", "  y el archivo", "",
    "• Respuesta de prueba local", "", "  Worked for <1s • 20:39", "",
    "› Ask Codex to do anything", "  Context 0% used",
  ], 10, 2).buffer;
  const sent = lastCodexPrompt(active);
  assert.deepEqual(sent, { text: "Revisá esta carpeta\ny el archivo", first: 3, end: 4 });
  assert.equal(responsePreview(active, "codex", sent.end), "Respuesta de prueba local");
});

test("Codex distingue dos envíos iguales del texto todavía en edición", () => {
  const { active } = screen(["› Hola", "• Uno", "› Hola", "• Dos", "› Borrador"], 4).buffer;
  assert.equal(lastCodexPrompt(active).first, 2);
  assert.equal(lastCodexPrompt({ ...active, cursorY: 2 }).first, 0);
});
