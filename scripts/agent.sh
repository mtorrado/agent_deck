#!/bin/sh
# AgentDeck (macOS): abre el selector de agente en la carpeta actual.
# Copiar a una carpeta del PATH con el nombre `agent` (p. ej. /usr/local/bin/agent)
# y darle permiso de ejecución: chmod +x /usr/local/bin/agent
/Applications/AgentDeck.app/Contents/MacOS/agent-deck --here "$PWD" >/dev/null 2>&1 &
