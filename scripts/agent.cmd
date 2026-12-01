@echo off
rem AgentDeck: abre el selector de agente en la carpeta actual.
rem Copiar a una carpeta del PATH (p. ej. %USERPROFILE%\.local\bin).
start "" "%USERPROFILE%\Desktop\agent-deck\src-tauri\target\release\agent-deck.exe" --here
