# AgentDeck

Un panel de control para trabajar con varios agentes de código a la vez. En lugar de tener una ventana de terminal por agente, AgentDeck las reúne en una sola app y te dice cuál está trabajando y cuál te está esperando.

- **Pestañas y grupos:** organizá las sesiones en grupos con nombre y color, como los grupos de pestañas de un navegador.
- **Vista en columnas:** poné varias sesiones lado a lado y repartí el espacio arrastrando.
- **Avisos:** indicador en la pestaña, parpadeo en la barra de tareas y notificación de Windows cuando un agente termina, pide permiso o hace una pregunta. Con Claude Code usa sus hooks para saber exactamente qué pasó; con el resto, una heurística sobre la salida de la terminal.
- **Sesiones persistentes:** al reabrir la app las pestañas siguen ahí y retoman la conversación anterior.
- **Arrastrar archivos:** soltá un archivo del Explorador sobre una sesión para pegar su ruta en el prompt.
- **Cualquier CLI:** Claude Code, Codex, Gemini, Antigravity, PowerShell o un comando propio.

Hecha con Tauri 2 (Rust) y xterm.js. Por ahora solo Windows.

## Desarrollo

Requiere Node.js y Rust.

```sh
npm install
npm run tauri dev
```

## Instalador

```sh
npm run tauri build
```

El instalador queda en `src-tauri/target/release/bundle/nsis/`.
