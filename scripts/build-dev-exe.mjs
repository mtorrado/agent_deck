// Compila la versión dev de AgentDeck como un .exe independiente (no necesita
// `npm run app:dev` corriendo) y lo deja en la raíz del repo: «AgentDeck Dev.exe».
//
// - Usa tauri.dev.conf.json: otro identificador, así convive con el AgentDeck
//   instalado (instancia única y datos guardados separados).
// - Es un build --debug: no registra el menú contextual "Abrir AgentDeck aquí"
//   (eso queda para la versión instalada) y permite abrir DevTools.
// - Se copia fuera de target/, porque `tauri dev` reescribe target/debug.
//
// Uso: npm run app:exe

import { execSync } from "node:child_process";
import { copyFileSync } from "node:fs";
import { join } from "node:path";

if (process.platform !== "win32") {
  console.error("app:exe por ahora es solo para Windows.");
  process.exit(1);
}

const root = join(import.meta.dirname, "..");
execSync("npx tauri build --debug --no-bundle --config src-tauri/tauri.dev.conf.json", { cwd: root, stdio: "inherit" });

const exe = join(root, "AgentDeck Dev.exe");
try {
  copyFileSync(join(root, "src-tauri", "target", "debug", "agent-deck.exe"), exe);
} catch (err) {
  if (err.code === "EBUSY" || err.code === "EPERM") {
    console.error("\nNo pude reemplazar el .exe: cerrá «AgentDeck (dev)» y volvé a correr npm run app:exe.");
    process.exit(1);
  }
  throw err;
}
console.log(`\nListo: ${exe}`);
