# AgentDeck

Un panel de control para trabajar con varios agentes de código a la vez. En lugar de tener una ventana de terminal por agente, AgentDeck las reúne en una sola app y te dice cuál está trabajando y cuál te está esperando.

- **Pestañas y grupos:** organizá las sesiones en grupos con nombre y color, como los grupos de pestañas de un navegador.
- **Vista en columnas:** poné varias sesiones lado a lado y repartí el espacio arrastrando.
- **Avisos:** indicador en la pestaña, parpadeo en la barra de tareas y notificación del sistema cuando un agente termina, pide permiso o hace una pregunta. Con Claude Code usa sus hooks para saber exactamente qué pasó; con el resto, una heurística sobre la salida de la terminal.
- **Mascota:** una figura animada en su propia ventana, siempre visible, que podés arrastrar a donde quieras (el botón de la huella, al pie de la barra lateral, abre el selector: Developer, Knight, Rubber Duck, Rubik Cube; elegís una y aparece). El caballero marcha mientras los agentes trabajan, levanta la espada cuando uno termina, la agita cuando uno te necesita y descansa junto a una fogata cuando no pasa nada; el developer teclea, y su monitor avisa; el patito de goma nada, salta o se sacude; el cubo se resuelve y se vuelve a mezclar. Un globo lista las sesiones que te esperan; un click te lleva a la más urgente.
- **Sesiones persistentes:** al reabrir la app las pestañas siguen ahí y retoman la conversación anterior.
- **Panel de archivos:** árbol de la carpeta de la sesión (`Ctrl+Shift+E`) para crear archivos y carpetas, abrirlos, arrastrarlos al prompt y copiar adentro lo que sueltes desde el escritorio.
- **Uso de Claude:** al pie del panel de archivos, el contexto que lleva la sesión y los límites de 5 horas y semanal de la cuenta (los de la cuenta, solo con suscripción). Sale del `statusLine` de Claude Code; si ya tenés uno configurado, se sigue mostrando.
- **Zoom de las terminales:** con los atajos de un navegador: `Ctrl` + rueda, `Ctrl` + `+` / `-` y `Ctrl+0` para volver al 100% (`⌘` en macOS).
- **Arrastrar archivos:** soltá un archivo del Explorador o de Finder sobre una sesión para pegar su ruta en el prompt.
- **Agentes y terminales:** Claude Code, Codex, Antigravity, GitHub Copilot, Cursor Agent y la terminal del sistema (PowerShell o CMD en Windows).

Al abrir AgentDeck se comparan las versiones locales de Claude Code y Codex con las publicadas en npm. Elegí qué actualizar o qué versión omitir. Desde **Comandos → Buscar actualizaciones de CLI** podés volver a consultar incluso las versiones omitidas. Cada instalación se ejecuta en una pestaña temporal y se verifica al terminar.

AgentDeck usa el actualizador de Claude Code y reconoce Codex instalado globalmente con npm. También admite instalaciones identificadas como casks de Homebrew. Para otros formatos de Codex indica que uses el instalador original. En Windows, cerrá las sesiones del CLI que quieras actualizar antes de iniciar la instalación.

Hecha con Tauri 2 (Rust) y xterm.js. Funciona en Windows y macOS.

## Descargar

La última compilación de `main` está siempre en el [pre-release **beta**](https://github.com/mtorrado/agent_deck/releases/tag/beta): instalador `.exe` para Windows y `.dmg` universal para macOS. Se reemplaza con cada cambio, así que puede tener errores.

## Desarrollo

Requiere Node.js y Rust.

```sh
npm install
npm run app:dev
```

`app:dev` usa otro identificador (`src-tauri/tauri.dev.conf.json`), así que corre al lado del AgentDeck instalado sin chocar con su instancia única ni compartir sus sesiones guardadas. `npm run tauri dev` usa el identificador real.

`npm run app:exe` (Windows) compila esa misma versión dev como un `.exe` independiente y lo deja en la raíz del repo: `AgentDeck Dev.exe` (ignorado por git). Para actualizarlo, cerrarlo y volver a correr el comando.

## Instaladores

En la máquina propia:

```sh
npm run tauri build
```

En Windows el instalador queda en `src-tauri/target/release/bundle/nsis/`; en macOS, el `.dmg` queda en `src-tauri/target/release/bundle/dmg/`.

Sin una Mac, el `.dmg` se genera con GitHub Actions: cada push a `main` lo compila (también se puede lanzar a mano desde **Actions → Build → Run workflow**), y al terminar publica los instaladores de macOS y Windows en el pre-release beta (también quedan como *artifacts* de la corrida). Si se sube un tag `v*` (por ejemplo `v0.1.0`), los instaladores se publican además en un Release.

### Abrir la app en macOS

El `.dmg` no está firmado con una cuenta de Apple Developer, así que macOS lo bloquea la primera vez. Después de copiar AgentDeck a Aplicaciones, ejecutar una vez:

```sh
xattr -cr /Applications/AgentDeck.app
```
