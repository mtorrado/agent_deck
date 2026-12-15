// Ventana de la mascota: una figura animada, siempre encima, que cuenta qué están
// haciendo las sesiones. No guarda estado propio: la ventana principal le manda el de
// las sesiones en curso (`pet-state`) y ella lo traduce a un ánimo, un globo y un resumen.
import { invoke } from "@tauri-apps/api/core";
import { emitTo, listen } from "@tauri-apps/api/event";
import { availableMonitors, getCurrentWindow, primaryMonitor } from "@tauri-apps/api/window";
import { PhysicalPosition } from "@tauri-apps/api/dpi";
import { createStage } from "./stage.js";
import { petKind } from "./kinds.js";
import { crearTemplario } from "./templario.js";
import { crearProgramador } from "./programador.js";
import { crearPatito } from "./patito.js";
import { crearCubo } from "./cubo.js";

const $ = (sel) => document.querySelector(sel);
const canvas = $("#stage");
const bubble = $("#bubble");
const chip = $("#chip");
const hideBtn = $("#hide");
const tools = $("#tools");
const sizeBtn = $("#size");
const sizes = $("#sizes");
const zzz = $("#zzz");

/** Fuera de la app (el servidor de Vite en un navegador) no hay ventana que manejar. */
const IN_APP = "__TAURI_INTERNALS__" in window;
const appWindow = IN_APP ? getCurrentWindow() : null;

/**
 * Cada mascota: cómo se crea, la zona que ocupa en la ventana (en píxeles lógicos: la
 * que se puede agarrar) y dónde le salen las "z" cuando duerme (`null` si el modelo
 * trae las suyas). Medidas a tamaño grande.
 */
const PETS = {
  templario: { create: crearTemplario, body: { x: 14, y: 124, width: 186, height: 232 }, zzz: { left: 112, top: 172 } },
  programador: { create: crearProgramador, body: { x: 10, y: 160, width: 284, height: 196 }, zzz: { left: 232, top: 150 } },
  cubo: { create: crearCubo, body: { x: 30, y: 195, width: 160, height: 161 }, zzz: null },
  patito: { create: crearPatito, body: { x: 40, y: 205, width: 160, height: 151 }, zzz: { left: 80, top: 190 } },
};
const MAX_ROWS = 3;

function h(tag, props = {}, ...children) {
  const el = Object.assign(document.createElement(tag), props);
  el.append(...children.filter((c) => c != null));
  return el;
}

const store = {
  get(key, fallback = "") {
    try { return localStorage.getItem(key) ?? fallback; } catch { return fallback; }
  },
  set(key, value) {
    try { localStorage.setItem(key, value); } catch { /* sin persistencia */ }
  },
};

// En la vista previa del navegador se puede elegir con `pet.html?pet=programador`.
const kind = petKind((!IN_APP && new URLSearchParams(location.search).get("pet")) || store.get("petKind")).id;
const { create } = PETS[kind];
const stage = createStage(canvas, create, { shift: 0.385 });
document.documentElement.dataset.pet = kind;

// ───────────────────── Tamaño ─────────────────────
// La ventana no cambia: la figura se achica hacia su esquina de abajo a la izquierda,
// y el globo, el resumen y los botones se acomodan a ella (ver `--s` en pet.css).

const SIZES = { chico: 0.7, mediano: 0.85, grande: 1 };
let scale = 1;
let BODY = PETS[kind].body;

/** Un punto medido a tamaño grande, donde queda con el tamaño actual. */
const scaled = (x, y) => ({ x: x * scale, y: innerHeight - (innerHeight - y) * scale });

function setSize(name) {
  const size = name in SIZES ? name : "mediano";
  scale = SIZES[size];
  store.set("petSize", size);
  document.documentElement.style.setProperty("--s", scale);
  for (const btn of sizes.children) btn.classList.toggle("on", btn.dataset.size === size);
  const { body, zzz: z } = PETS[kind];
  BODY = { ...scaled(body.x, body.y), width: body.width * scale, height: body.height * scale };
  if (!z) return;
  const at = scaled(z.left, z.top);
  zzz.style.left = `${at.x}px`;
  zzz.style.top = `${at.y}px`;
}
// En la vista previa del navegador también vale `pet.html?size=chico`.
setSize((!IN_APP && new URLSearchParams(location.search).get("size")) || store.get("petSize"));

// ───────────────────── Estado de las sesiones ─────────────────────

/** [{ id, name, state: "urgent" | "ready" | "working" | "idle", text }], lo urgente primero. */
let sessions = [];
let hover = false;

const count = (state) => sessions.filter((s) => s.state === state).length;
const waiting = () => sessions.filter((s) => s.state === "urgent" || s.state === "ready");

function mood() {
  if (count("urgent")) return "alert";
  if (count("ready")) return "cheer";
  if (count("working")) return "working";
  return sessions.length ? "idle" : "sleep";
}

/** Trae la ventana principal al frente, en la sesión `id` si se indica. */
function openSession(id) {
  if (IN_APP) invoke("pet_focus", { id: id ?? null }).catch(() => {});
}

function row(s) {
  const el = h("button", { type: "button", className: "row", title: `${s.name}\n${s.text}` },
    h("span", { className: "dot" }),
    h("span", { className: "name", textContent: s.name }),
    h("span", { className: "text", textContent: s.text }),
  );
  el.dataset.state = s.state;
  el.addEventListener("click", () => openSession(s.id));
  return el;
}

// ───────────────────── Ánimo estable ─────────────────────
// El estado de una sesión parpadea: tipear en el prompt o un redibujado de pantalla la
// dejan "trabajando" un instante, y entre dos pasos un agente se queda quieto un
// momento. Si la figura siguiera cada parpadeo se levantaría y se sentaría sin parar.
// Por eso un cambio de ánimo solo se muestra si se sostiene; el globo y el resumen sí
// dicen siempre el estado del momento.

const START_WORK = 2500; // trabajando sin pausa este tiempo (ms) antes de levantarse
const STOP_WORK = 2500; // quieta este tiempo antes de volver a descansar
const SETTLE = 800; // para dejar un aviso que ya atendiste

const resting = (m) => m === "idle" || m === "sleep";
let shown = null; // el ánimo que se está mostrando
let wanted = null; // el ánimo al que se quiere pasar, si se sostiene
let moodTimer = 0;

/** Cuánto tiene que sostenerse el paso de un ánimo a otro para mostrarlo. */
function holdTime(from, to) {
  // Un aviso se muestra ya; entre dos ánimos de descanso no hay nada que esperar.
  if (!from || to === "alert" || to === "cheer" || (resting(from) && resting(to))) return 0;
  if (to === "working") return resting(from) ? START_WORK : 0;
  return from === "working" ? STOP_WORK : SETTLE;
}

function showMood(next) {
  shown = next;
  wanted = null;
  stage.setMood(next);
  zzz.hidden = next !== "sleep" || !PETS[kind].zzz;
}

function settleMood(next) {
  if (next === wanted) return; // ya está esperando su turno
  clearTimeout(moodTimer);
  wanted = null;
  if (next === shown) return; // volvió a como estaba: no cambia nada
  const wait = holdTime(shown, next);
  if (!wait) return showMood(next);
  wanted = next;
  moodTimer = setTimeout(() => showMood(next), wait);
}

function render() {
  settleMood(mood());
  tools.hidden = !hover;
  if (!hover) openSizes(false); // al irse el mouse, las opciones de tamaño se guardan

  // Globo: lo que te espera se muestra siempre; el resto, solo al pasar el mouse.
  const queue = waiting();
  const list = hover ? sessions : queue;
  bubble.hidden = !list.length && !hover;
  bubble.className = count("urgent") ? "urgent" : queue.length ? "ready" : "";
  const extra = list.length - MAX_ROWS;
  const rows = list.slice(0, MAX_ROWS).map(row);
  if (extra > 0) rows.push(h("div", { className: "more", textContent: `+${extra} más` }));
  if (!list.length) rows.push(h("div", { className: "none", textContent: "Sin sesiones en curso" }));
  bubble.replaceChildren(...rows);

  // Resumen: cuántas trabajan y cuántas te esperan.
  const parts = [];
  if (count("working")) parts.push(h("span", {}, h("b", { textContent: count("working") }), " trabajando"));
  if (queue.length) {
    parts.push(h("span", { className: count("urgent") ? "wait urgent" : "wait" },
      h("b", { textContent: queue.length }), queue.length === 1 ? " te espera" : " te esperan"));
  }
  if (!parts.length && sessions.length) parts.push(h("span", {}, h("b", { textContent: sessions.length }), " en reposo"));
  chip.hidden = !parts.length;
  chip.replaceChildren(...parts.flatMap((part, i) => (i ? [" · ", part] : [part])));

  syncRegions();
}

// ───────────────────── Zonas que reciben el mouse ─────────────────────
// La ventana es más grande que la figura; lo transparente deja pasar los clicks a lo
// que haya debajo. Rust necesita saber qué rectángulos sí son nuestros.

let lastRegions = "";
function syncRegions() {
  if (!IN_APP) return;
  const regions = [BODY];
  for (const el of [bubble, chip, tools]) {
    if (el.hidden) continue;
    const { x, y, width, height } = el.getBoundingClientRect();
    // El globo llega hasta la figura, así el mouse pasa de una al otro sin soltarse.
    // Lo mismo los botones, que quedan al costado de la figura.
    if (el === bubble) regions.push({ x: x - 12, y, width: width + 12, height: height + 12 });
    else if (el === tools) regions.push({ x: x - 12, y: y - 4, width: width + 16, height: height + 8 });
    else regions.push({ x, y, width, height });
  }
  const next = JSON.stringify(regions);
  if (next === lastRegions) return;
  lastRegions = next;
  invoke("pet_regions", { regions }).catch(() => {});
}

// ───────────────────── Mouse ─────────────────────
// Arrastrar la figura mueve la ventana; un click sin arrastre abre la sesión que más
// te necesita (o solo trae la app al frente).

let press = null;
canvas.addEventListener("pointerdown", (e) => {
  if (e.button === 0) press = { x: e.screenX, y: e.screenY };
});
canvas.addEventListener("pointermove", (e) => {
  if (!press || Math.hypot(e.screenX - press.x, e.screenY - press.y) < 4) return;
  press = null;
  // El sistema se queda con el arrastre: el botón se suelta sin que nos enteremos.
  appWindow?.startDragging().catch(() => {});
});
canvas.addEventListener("pointerup", () => {
  if (!press) return;
  press = null;
  openSession(waiting()[0]?.id);
});
canvas.addEventListener("pointerleave", () => { press = null; });

chip.addEventListener("click", () => openSession(waiting()[0]?.id));
hideBtn.addEventListener("click", () => {
  if (IN_APP) emitTo("main", "pet-hide").catch(() => {});
});
function openSizes(open) {
  sizes.hidden = !open;
  sizeBtn.setAttribute("aria-expanded", String(open));
}
sizeBtn.addEventListener("click", () => {
  openSizes(sizes.hidden);
  syncRegions();
});
sizes.addEventListener("click", (e) => {
  const size = e.target.closest("button")?.dataset.size;
  if (!size) return;
  setSize(size);
  openSizes(false);
  syncRegions();
});

// ───────────────────── Lugar en la pantalla ─────────────────────

const inside = (area, x, y) => x >= area.position.x && y >= area.position.y
  && x < area.position.x + area.size.width && y < area.position.y + area.size.height;

/**
 * Vuelve a donde la dejaste; si ese lugar ya no existe, abajo a la derecha. El tamaño
 * se calcula con la escala del monitor de destino y no con el actual de la ventana:
 * recién creada puede estar en otro monitor, y al mudarse Windows la reescala.
 */
async function place() {
  const [monitors, primary] = await Promise.all([availableMonitors(), primaryMonitor()]);
  const width = (m) => innerWidth * m.scaleFactor;
  const height = (m) => innerHeight * m.scaleFactor;
  let saved = null;
  try { saved = JSON.parse(store.get("petPosition", "null")); } catch { /* sin guardar */ }
  // Vale si el centro de la ventana cae en algún monitor (pudo desconectarse uno).
  const visible = saved && monitors.some((m) => inside(m, saved.x + width(m) / 2, saved.y + height(m) / 2));
  if (visible) return appWindow.setPosition(new PhysicalPosition(saved.x, saved.y));
  const monitor = primary ?? monitors[0];
  if (!monitor) return;
  const area = monitor.workArea ?? monitor;
  await appWindow.setPosition(new PhysicalPosition(
    Math.round(area.position.x + area.size.width - width(monitor)),
    Math.round(area.position.y + area.size.height - height(monitor)),
  ));
}

let saveTimer = 0;
function rememberPosition({ payload }) {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => store.set("petPosition", JSON.stringify({ x: payload.x, y: payload.y })), 300);
}

// ───────────────────── Arranque ─────────────────────

let onFirstState = null;
function applyState(state) {
  sessions = state.sessions ?? [];
  if (state.theme) document.documentElement.dataset.theme = state.theme;
  render();
  onFirstState?.();
}

async function init() {
  const theme = store.get("theme", "system");
  document.documentElement.dataset.theme = theme === "light" || theme === "dark"
    ? theme
    : matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  new ResizeObserver(syncRegions).observe(bubble);

  if (!IN_APP) {
    // En el navegador la página es más ancha que la ventana real: se la acota a su tamaño.
    document.body.style.cssText = "position: relative; width: 300px; height: 360px;";
    stage.start();
    // Vista previa en el navegador: `pet.html?demo=alert` (o cheer, working, idle, sleep).
    const demo = new URLSearchParams(location.search).get("demo") ?? "working";
    const sample = (state, name, text) => ({ id: name, name, state, text });
    hover = demo === "hover";
    applyState({
      sessions: {
        alert: [sample("urgent", "api-server", "Pide permiso: usar Bash"), sample("ready", "docs", "Terminó · te toca"), sample("working", "frontend", "Trabajando…")],
        cheer: [sample("ready", "docs", "Terminó · te toca"), sample("working", "frontend", "Trabajando…")],
        working: [sample("working", "frontend", "Trabajando…"), sample("idle", "docs", "En reposo")],
        hover: [sample("working", "frontend", "Trabajando…"), sample("idle", "docs", "En reposo")],
        idle: [sample("idle", "docs", "En reposo")],
      }[demo] ?? [],
    });
    return;
  }

  await Promise.all([
    listen("pet-state", ({ payload }) => applyState(payload)),
    // Se eligió otra mascota en la ventana principal: se recarga con el modelo nuevo.
    listen("pet-kind", ({ payload }) => {
      if (payload !== kind) location.reload();
    }),
    listen("pet-hover", ({ payload }) => {
      hover = payload;
      render();
    }),
    appWindow.onMoved(rememberPosition),
  ]);
  await place().catch(() => {});
  // La ventana principal contesta con el estado actual. Se lo espera un momento antes
  // de mostrarse: así la figura aparece ya en su ánimo, sin pasar antes por otro.
  const first = new Promise((resolve) => { onFirstState = resolve; });
  emitTo("main", "pet-ready").catch(() => {});
  await Promise.race([first, new Promise((resolve) => setTimeout(resolve, 800))]);
  onFirstState = null;
  render();
  stage.start();
  await appWindow.show().catch(() => {});
}

init();
