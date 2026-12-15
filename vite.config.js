import { defineConfig } from "vite";

export default defineConfig({
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    watch: { ignored: ["**/src-tauri/**"] },
  },
  build: {
    target: "esnext",
    outDir: "dist",
    // Dos páginas: la app y la ventana de la mascota.
    rolldownOptions: { input: ["index.html", "pet.html"] },
  },
});
