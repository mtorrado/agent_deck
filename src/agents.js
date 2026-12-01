// Identidad visual de cada CLI. Los logos oficiales salen de simple-icons;
// los que no están ahí (p. ej. Codex/OpenAI, Aider) usan un monograma.
// Para usar un logo propio: agregá `svg: "<svg ...>...</svg>"` a la entrada,
// o `img: <ruta importada>` para un PNG (ver Antigravity).
import {
  siClaude,
  siGooglegemini,
  siGithubcopilot,
  siCursor,
  siOpencode,
  siQwen,
} from "simple-icons";
import antigravityLogo from "./logos/antigravity.png";

export const AGENT_UI = {
  claude: { icon: siClaude, bg: "#d97757" },
  codex: { mono: "Cx", bg: "#10a37f" },
  antigravity: { img: antigravityLogo, bg: "#f3f5f9" },
  gemini: { icon: siGooglegemini, bg: "linear-gradient(135deg,#4285f4,#9b72cb 55%,#d96570)" },
  copilot: { icon: siGithubcopilot, bg: "#2b3137" },
  cursor: { icon: siCursor, bg: "#2a2a2a" },
  opencode: { icon: siOpencode, bg: "#3a3d45" },
  qwen: { icon: siQwen, bg: "#6950ef" },
  aider: { mono: "Ai", bg: "#14a35a" },
  shell: { mono: ">_", bg: "#2f6fb5" },
  cmd: { mono: "C:\\", bg: "#0c0c0c" },
  custom: { mono: "$", bg: "#5b6472" },
};

/** Crea el mosaico con el logo del agente. */
export function logoEl(agentId) {
  const ui = AGENT_UI[agentId] ?? AGENT_UI.custom;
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
