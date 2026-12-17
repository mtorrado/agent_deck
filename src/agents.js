// Identidad visual de cada CLI. Los logos oficiales salen de simple-icons;
// los que no están ahí usan un PNG propio (Codex, PowerShell…) o un monograma.
// Para usar un logo propio: agregá `svg: "<svg ...>...</svg>"` a la entrada,
// o `img: <ruta importada>` para un PNG (ver Antigravity).
import {
  siClaude,
  siGithubcopilot,
  siCursor,
} from "simple-icons";
import antigravityLogo from "./logos/antigravity.png";
import codexLogo from "./logos/codex.png";
import powershellLogo from "./logos/powershell.png";
import cmdLogo from "./logos/cmd.png";

// Fuera de Windows el agente "shell" es la terminal del sistema (zsh/bash), no PowerShell.
const IS_WINDOWS = navigator.userAgent.includes("Windows");

export const AGENT_UI = {
  claude: { icon: siClaude, bg: "#d97757" },
  codex: { img: codexLogo, bg: "#f3f5f9" },
  antigravity: { img: antigravityLogo, bg: "#f3f5f9" },
  copilot: { icon: siGithubcopilot, bg: "#2b3137" },
  cursor: { icon: siCursor, bg: "#2a2a2a" },
  shell: IS_WINDOWS ? { img: powershellLogo, bg: "#f3f5f9" } : { mono: ">_", bg: "#2f6fb5" },
  cmd: { img: cmdLogo, bg: "#f3f5f9" },
  "codex-update": { img: codexLogo, bg: "#f3f5f9" },
  "claude-update": { icon: siClaude, bg: "#d97757" },
};

/** Crea el mosaico con el logo del agente. */
export function logoEl(agentId) {
  const ui = AGENT_UI[agentId] ?? AGENT_UI.shell;
  const el = document.createElement("span");
  el.className = "logo";
  el.style.background = ui.bg;
  if (ui.svg) {
    el.innerHTML = ui.svg;
  } else if (ui.img) {
    const img = document.createElement("img");
    img.src = ui.img;
    img.alt = "";
    img.draggable = false;
    el.append(img);
  } else if (ui.icon) {
    el.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${ui.icon.path}"/></svg>`;
  } else {
    el.textContent = ui.mono;
    el.classList.add("mono");
  }
  return el;
}
